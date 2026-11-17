import assert from "node:assert/strict"
import test from "node:test"
async function helper() {
  const h = await import("../src/thread-discovery.js").catch(() => null)
  assert.ok(h, "thread discovery helper must exist")
  return h
}
const ids = { guildId: "100", channelId: "200" }, identity = { applicationId: "300", botId: "400" }
test("thread discovery preserves explicit selector values and compiles only native query fields", async () => {
  const h = await helper(),
    r = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      name: "  cafe\u0301 & literal  ",
      slop: 0,
      archived: false,
      tagIds: ["500", "600"],
      tagSetting: "match_all",
    })
  assert.equal(r.limit, 25)
  assert.equal(r.offset, 0)
  assert.equal(r.includeStarterMessages, false)
  const wire = new URLSearchParams(h.compileThreadSearchNativeQuery(h.threadSearchNativeQuery(r)))
  assert.equal(wire.get("name"), "  cafe\u0301 & literal  ")
  assert.equal(wire.get("slop"), "0")
  assert.equal(wire.get("archived"), "false")
  assert.deepEqual(wire.getAll("tag"), ["500", "600"])
  assert.equal(wire.has("guildId"), false)
  assert.throws(() =>
    h.normalizeThreadSearchNativeQuery({
      ...h.threadSearchNativeQuery(r),
      acknowledgeIncidentalStarterContent: true,
    })
  )
  assert.throws(() =>
    h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      offset: -0,
    })
  )
})
test("thread discovery cursors bind context without becoming authority or rounding archive time", async () => {
  const h = await helper(),
    request = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      name: "literal",
    }),
    queryDigest = h.threadDiscoveryQueryDigest(identity, request),
    next = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      name: "literal",
      continuation: { queryDigest, offset: 25 },
    })
  assert.equal(h.assertThreadDiscoveryContinuation(identity, next), queryDigest)
  assert.throws(() => h.assertThreadDiscoveryContinuation({ ...identity, botId: "401" }, next))
  assert.throws(() =>
    h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      offset: 0,
      continuation: { queryDigest, offset: 25 },
    })
  )
  const stamp = "2026-11-17T00:00:00.123456789+00:00",
    list = h.normalizeListThreadsRequest({ ...ids, beforeTimestamp: stamp })
  assert.equal(h.threadArchiveNativeQuery(list).before, stamp)
  assert.equal(list.includeActive, false)
  assert.throws(() =>
    h.normalizeListThreadsRequest({ ...ids, visibility: "joined-private", beforeTimestamp: stamp })
  )
})
test("thread discovery closed request and native options refuse caller callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  for (
    const value of [
      new Proxy({}, {
        ownKeys() {
          callbacks++
          return []
        },
      }),
      Object.defineProperty({ ...ids }, "name", {
        enumerable: true,
        get() {
          callbacks++
          return "private"
        },
      }),
      Object.create({ guildId: "100" }),
      { ...ids, unknown: "private" },
    ]
  ) assert.throws(() => h.normalizeSearchThreadsRequest(value))
  const controller = new AbortController(),
    options = h.captureThreadDiscoveryRequestOptions({ signal: controller.signal })
  assert.notEqual(options.signal, controller.signal)
  assert.equal(Object.isFrozen(options), true)
  controller.abort()
  assert.equal(options.signal!.aborted, true)
  assert.equal(callbacks, 0)
})

function thread(id = "500", type = 11) {
  return {
    id,
    guild_id: "100",
    parent_id: "200",
    type,
    name: "  cafe\u0301\nprivate title  ",
    flags: 0,
    owner_id: "600",
    thread_metadata: {
      archived: false,
      archive_timestamp: null,
      auto_archive_duration: 1440,
      locked: false,
    },
    message_count: 0,
    member_count: 0,
    total_message_sent: 0,
    member: { user: { username: "private-profile" } },
    future: { private: "private-unknown" },
  }
}
function page(threads: unknown[] = []) {
  return { threads, members: [{ user: { username: "private-member" } }], has_more: false }
}
test("thread discovery metadata preserves omitted/null/raw text and unknown enum privacy", async () => {
  const h = await helper(), row = h.snapshotThreadDiscoveryRow(thread(), ids)
  assert.equal(row.view.name.state, "reported")
  assert.equal((row.view.name as any).value, thread().name)
  assert.deepEqual((row.view.metadata as any).value.archiveTimestamp, { state: "null" })
  assert.equal(row.view.unknownFieldCount, 1)
  assert.equal(row.view.completeSupportedProjection, false)
  assert.doesNotMatch(JSON.stringify(row), /private-profile|private-unknown/)
  const future = h.snapshotThreadDiscoveryRow({ ...thread(), type: 99 }, ids)
  assert.equal(future.view.type, null)
  assert.equal(future.view.unknownEnumCount, 1)
  assert.equal(future.raw.type, 99)
  const missing = thread() as any
  delete missing.name
  assert.equal(h.snapshotThreadDiscoveryRow(missing, ids).view.name.state, "omitted")
  assert.throws(() => h.snapshotThreadDiscoveryRow({ ...thread(), guild_id: "101" }, ids))
})
test("thread discovery recognizes actualHTTP200/202 and discards incidental messages in false mode", async () => {
  const h = await helper(),
    expected = { ...ids, parentType: 0 as const, includeStarterMessages: false },
    data = {
      ...page([thread()]),
      total_results: 12,
      first_messages: [{ content: "private-content", author: { username: "private" } }],
    },
    sample = h.parseThreadSearchResponse({ status: 200, body: data }, expected)
  assert.equal(sample.kind, "page")
  assert.deepEqual((sample as any).starterCandidates, [])
  assert.equal((sample as any).discardedStarterMessageCount, 1)
  assert.doesNotMatch(JSON.stringify(sample), /private-content|private-member/)
  const indexing = h.parseThreadSearchResponse({
    status: 202,
    body: { message: "private-provider", code: 110000, documents_indexed: 42, retry_after: 3 },
  }, expected)
  assert.equal(indexing.kind, "index-not-ready")
  assert.deepEqual((indexing as any).retryAfter, { value: 3, unit: "unknown" })
  assert.doesNotMatch(JSON.stringify(indexing), /private-provider/)
  assert.throws(() =>
    h.parseThreadSearchResponse({ status: 200, body: { code: 110000, retry_after: 3 } }, expected)
  )
  assert.throws(() => h.parseThreadSearchResponse({ status: 202, body: data }, expected))
})
test("thread search continuation uses raw page rows and exposes progress boundaries", async () => {
  const h = await helper(),
    r = h.normalizeSearchThreadsRequest({ ...ids, acknowledgeIncidentalStarterContent: true }),
    digest = h.threadDiscoveryQueryDigest(identity, r),
    sample = h.parseThreadSearchResponse({
      status: 200,
      body: { ...page([thread("500"), thread("501")]), has_more: true, total_results: 8 },
    }, { ...ids, parentType: 0, includeStarterMessages: false })
  const out = h.projectThreadSearchPage(sample, ["500"], digest, r, 0)
  assert.equal(out.kind, "search")
  assert.equal((out as any).page.nextContinuation.offset, 2)
  assert.equal((out as any).page.returned, 1)
  const empty = h.parseThreadSearchResponse({
    status: 200,
    body: { ...page(), has_more: true, total_results: 8 },
  }, { ...ids, parentType: 0, includeStarterMessages: false })
  assert.equal(
    (h.projectThreadSearchPage(empty, [], digest, r, 0) as any).page.continuationStatus,
    "non-advancing",
  )
  const end = h.normalizeSearchThreadsRequest({
    ...ids,
    acknowledgeIncidentalStarterContent: true,
    offset: 9975,
  })
  assert.equal(
    (h.projectThreadSearchPage(
      sample,
      ["500"],
      h.threadDiscoveryQueryDigest(identity, end),
      end,
      0,
    ) as any).page.continuationStatus,
    "offset-bound",
  )
})
test("combined discovery retains source arrays and lossless archive cursor without false merging", async () => {
  const h = await helper(),
    r = h.normalizeListThreadsRequest(ids),
    digest = h.threadDiscoveryQueryDigest(identity, r),
    stamp = "2026-11-17T00:00:00.123456789+00:00",
    active = h.parseThreadDiscoveryMetadataPage(page([thread()]), {
      ...ids,
      parentType: 0,
      kind: "active",
    }),
    archive = h.parseThreadDiscoveryMetadataPage({
      ...page([{
        ...thread(),
        name: "changed",
        thread_metadata: { ...thread().thread_metadata, archived: true, archive_timestamp: stamp },
      }]),
      has_more: true,
    }, { ...ids, parentType: 0, kind: "public" }),
    out = h.projectThreadDiscoveryPage(active, archive, ["500"], digest, r)
  assert.equal(out.activeThreads.length, 1)
  assert.equal(out.archivedThreads.length, 1)
  assert.equal(out.coverage.duplicateThreadCount, 1)
  assert.equal(out.coverage.conflictingThreadCount, 1)
  assert.equal(out.page.nextContinuation!.value, stamp)
  assert.equal(out.coverage.timestampTiesVerified, false)
  assert.doesNotMatch(JSON.stringify(out), /private-member|private-profile|private-unknown/)
  assert.throws(() =>
    h.parseThreadDiscoveryMetadataPage(page([{ ...thread(), guild_id: "101", parent_id: "999" }]), {
      ...ids,
      parentType: 0,
      kind: "active",
    })
  )
})

function message(id = "700", channelId = "500") {
  return {
    id,
    channel_id: channelId,
    author: { id: "800", username: "literal author" },
    content: "literal starter",
    timestamp: "2026-11-17T00:00:00.123456789Z",
    edited_timestamp: null,
    type: 0,
    flags: 0,
    pinned: false,
    mention_everyone: false,
    components: [],
    tts: false,
    mentions: [],
    mention_roles: [],
  }
}
test("thread discovery explicit starter projection binds known readable identities without inventing defaults", async () => {
  const h = await helper(),
    rows = [h.snapshotThreadDiscoveryRow(thread(), ids)],
    out = h.projectThreadSearchStarterMessages(
      [message(), message("500", "200"), message("999", "900")],
      rows,
      ["500"],
      { ...ids, parentType: 0 },
    )
  assert.equal(out.messages.length, 2)
  assert.equal(out.messages[0]!.binding, "thread-channel")
  assert.equal(out.messages[1]!.binding, "public-anchor")
  assert.equal(out.omittedUnboundCount, 1)
  const author = out.messages[0]!.message.author as any
  assert.equal(Object.hasOwn(author, "bot"), false)
  assert.equal(Object.hasOwn(author, "globalName"), false)
  assert.equal(Object.hasOwn(out.messages[0]!.message, "attachments"), false)
  assert.equal(out.partial, true)
  assert.equal(out.chronologicalStarterVerified, false)
  const forum = h.projectThreadSearchStarterMessages([message("500", "200")], rows, ["500"], {
    ...ids,
    parentType: 15,
  })
  assert.equal(forum.messages.length, 0)
  assert.equal(
    h.projectThreadSearchStarterMessages([message()], rows, [], { ...ids, parentType: 0 }).messages
      .length,
    0,
  )
  assert.throws(() =>
    h.projectThreadSearchStarterMessages([{ ...message(), guild_id: "101" }], rows, ["500"], {
      ...ids,
      parentType: 0,
    })
  )
})

test("thread search query boundary zero is distinct from positive resource identities", async () => {
  const h = await helper(),
    r = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      minId: "0",
      maxId: "18446744073709551615",
    })
  const wire = new URLSearchParams(h.compileThreadSearchNativeQuery(h.threadSearchNativeQuery(r)))
  assert.equal(wire.get("min_id"), "0")
  assert.equal(wire.get("max_id"), "18446744073709551615")
  for (const value of ["00", "01", "-1", "18446744073709551616"]) {
    assert.throws(() =>
      h.normalizeSearchThreadsRequest({
        ...ids,
        acknowledgeIncidentalStarterContent: true,
        minId: value,
      })
    )
  }
  assert.throws(() =>
    h.normalizeSearchThreadsRequest({
      ...ids,
      channelId: "0",
      acknowledgeIncidentalStarterContent: true,
    })
  )
  assert.throws(() =>
    h.normalizeSearchThreadsRequest({
      ...ids,
      tagIds: ["0"],
      acknowledgeIncidentalStarterContent: true,
    })
  )
})

test("thread discovery withholds cursors derived from scope-discarded rows and rejects foreign starter contexts", async () => {
  const h = await helper(),
    request = h.normalizeListThreadsRequest(ids),
    digest = h.threadDiscoveryQueryDigest(identity, request),
    archive = h.parseThreadDiscoveryMetadataPage({
      ...page([{
        ...thread(),
        thread_metadata: {
          ...thread().thread_metadata,
          archived: true,
          archive_timestamp: "2026-11-17T00:00:00.123456789Z",
        },
      }]),
      has_more: true,
    }, { ...ids, parentType: 0, kind: "public" }),
    active = h.parseThreadDiscoveryMetadataPage(page(), { ...ids, parentType: 0, kind: "active" })
  const out = h.projectThreadDiscoveryPage(active, archive, [], digest, request)
  assert.equal(out.page.nextContinuation, null)
  assert.equal(out.page.continuationStatus, "scope-cursor-withheld")
  assert.throws(() =>
    h.projectThreadSearchStarterMessages(
      [message()],
      [h.snapshotThreadDiscoveryRow(thread(), ids)],
      ["500"],
      { guildId: "101", channelId: "200", parentType: 0 },
    )
  )
})

test("thread discovery true output mode projects empty and bound pages through actual parser context", async () => {
  const h = await helper(),
    request = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      includeStarterMessages: true,
    }),
    digest = h.threadDiscoveryQueryDigest(identity, request)
  for (const first_messages of [[], [message()]]) {
    const sample = h.parseThreadSearchResponse({
      status: 200,
      body: { ...page([thread()]), first_messages, total_results: 1 },
    }, { ...ids, parentType: 0, includeStarterMessages: true })
    const out = h.projectThreadSearchPage(sample, ["500"], digest, request, 0)
    assert.equal(out.kind, "search")
    assert.equal((out as any).firstMessages.messages.length, first_messages.length)
    assert.equal((out as any).firstMessages.state, "reported")
  }
})

test("thread discovery response budget charges only actual body and withholds oversized final output", async () => {
  const h = await helper(),
    base = { message: "", code: 110000, documents_indexed: 0, retry_after: 3 },
    padding = h.THREAD_DISCOVERY_LIMITS.responseBytes -
      Buffer.byteLength(JSON.stringify(base), "utf8"),
    body = { ...base, message: "x".repeat(padding) },
    expected = { ...ids, parentType: 0 as const, includeStarterMessages: false }
  assert.equal(
    Buffer.byteLength(JSON.stringify(body), "utf8"),
    h.THREAD_DISCOVERY_LIMITS.responseBytes,
  )
  const sample = h.parseThreadSearchResponse({ status: 202, body }, expected)
  assert.equal(sample.kind, "index-not-ready")
  assert.throws(() =>
    h.parseThreadSearchResponse(
      { status: 202, body: { ...body, message: body.message + "x" } },
      expected,
    )
  )
  const outputLimit = h.THREAD_DISCOVERY_LIMITS.outputBytes
  assert.doesNotThrow(() => h.assertThreadDiscoveryOutputSize({ x: "a".repeat(outputLimit - 8) }))
  assert.throws(
    () => h.assertThreadDiscoveryOutputSize({ x: "a".repeat(outputLimit - 7) }),
    (error) => (error as any).reasonCode === "output-limit",
  )
})
test("thread discovery response and projector boundaries reject hostile fields without callbacks", async () => {
  const h = await helper()
  let callbacks = 0
  const evil = new Proxy({}, {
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
    }),
    getter = Object.defineProperty({ status: 200 }, "body", {
      enumerable: true,
      get() {
        callbacks++
        return page()
      },
    }),
    expected = { ...ids, parentType: 0 as const, includeStarterMessages: false }
  for (
    const wrapper of [evil, getter, { status: 201, body: { ...page(), total_results: 0 } }, {
      status: 200,
      body: { ...page(), total_results: 0, has_more: null },
    }, {
      status: 202,
      body: { message: "private", code: "110000", documents_indexed: 0, retry_after: 3 },
    }]
  ) assert.throws(() => h.parseThreadSearchResponse(wrapper, expected))
  const sample = h.parseThreadSearchResponse(
      { status: 200, body: { ...page(), total_results: 0 } },
      expected,
    ),
    request = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
    }),
    digest = h.threadDiscoveryQueryDigest(identity, request)
  assert.throws(() => h.projectThreadSearchPage(evil as never, [], digest, request, 0))
  assert.throws(() =>
    h.projectThreadSearchStarterMessages([evil], [], [], { ...ids, parentType: 0 })
  )
  assert.throws(() => h.projectThreadSearchPage({ ...sample } as never, [], digest, request, 0))
  assert.equal(callbacks, 0)
})
test("combined discovery cursors never regress or loop and preserve source duplicate observations", async () => {
  const h = await helper(),
    stamp = "2026-11-17T00:00:00.123456789Z",
    request = h.normalizeListThreadsRequest({ ...ids, beforeTimestamp: stamp }),
    digest = h.threadDiscoveryQueryDigest(identity, request),
    archive = h.parseThreadDiscoveryMetadataPage({
      ...page([{
        ...thread(),
        thread_metadata: { ...thread().thread_metadata, archived: true, archive_timestamp: stamp },
      }]),
      has_more: true,
    }, { ...ids, parentType: 0, kind: "public" }),
    out = h.projectThreadDiscoveryPage(null, archive, ["500"], digest, request)
  assert.equal(out.page.nextContinuation, null)
  assert.equal(out.page.continuationStatus, "non-advancing")
  const joinedRequest = h.normalizeListThreadsRequest({
      ...ids,
      visibility: "joined-private",
      beforeThreadId: "600",
    }),
    joined = h.parseThreadDiscoveryMetadataPage({
      ...page([{
        ...thread("600", 12),
        thread_metadata: { ...thread().thread_metadata, archived: true },
      }]),
      has_more: true,
    }, { ...ids, parentType: 0, kind: "joined-private" })
  assert.equal(
    h.projectThreadDiscoveryPage(
      null,
      joined,
      ["600"],
      h.threadDiscoveryQueryDigest(identity, joinedRequest),
      joinedRequest,
    ).page.continuationStatus,
    "non-advancing",
  )
  const unknown = h.parseThreadDiscoveryMetadataPage({ threads: [], members: [] }, {
    ...ids,
    parentType: 0,
    kind: "public",
  })
  assert.equal(
    h.projectThreadDiscoveryPage(null, unknown, [], digest, request).page.continuationStatus,
    "cursor-evidence",
  )
})

test("thread discovery native selector bounds and omission remain closed and exact", async () => {
  const h = await helper()
  for (
    const selector of [
      { slop: 101 },
      { slop: -1 },
      { limit: 0 },
      { limit: 26 },
      { offset: 9976 },
      { includeStarterMessages: null },
      { tagIds: ["500", "500"] },
      { tagIds: Array.from({ length: 21 }, (_, i) => String(i + 500)) },
      { tagSetting: "any" },
      { sortBy: "name" },
      { sortOrder: "descending" },
      { name: "x".repeat(101) },
      { name: "\ud800" },
      { continuation: { queryDigest: "secret", offset: 1 } },
    ]
  ) {
    assert.throws(() =>
      h.normalizeSearchThreadsRequest({
        ...ids,
        acknowledgeIncidentalStarterContent: true,
        ...selector,
      })
    )
  }
  const omitted = h.threadSearchNativeQuery(
    h.normalizeSearchThreadsRequest({ ...ids, acknowledgeIncidentalStarterContent: true }),
  )
  assert.deepEqual(omitted, { limit: 25, offset: 0 })
  const present = h.threadSearchNativeQuery(
    h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      name: "",
      tagIds: [],
      archived: false,
      slop: 0,
    }),
  )
  assert.equal(Object.hasOwn(present, "name"), true)
  assert.deepEqual(present.tagIds, [])
  for (
    const request of [
      { ...ids, limit: 1 },
      { ...ids, limit: 101 },
      { ...ids, visibility: "private", beforeThreadId: "500" },
      { ...ids, beforeTimestamp: "2026-02-31T00:00:00Z" },
      {
        ...ids,
        continuation: { queryDigest: `sha256:${"a".repeat(64)}`, kind: "thread-id", value: "500" },
      },
    ]
  ) assert.throws(() => h.normalizeListThreadsRequest(request))
})
test("thread discovery unknown future type never echoes its code and scalar nullability follows primary shape", async () => {
  const h = await helper(),
    raw = {
      ...thread(),
      type: 999,
      member_count: -1,
      thread_metadata: {
        ...thread().thread_metadata,
        archive_timestamp: "2026-11-17T01:00:00.123456789+01:00",
        future: { private: "not-output" },
      },
    },
    row = h.snapshotThreadDiscoveryRow(raw, ids)
  assert.equal(row.view.type, null)
  assert.equal(row.view.unknownEnumCount, 1)
  assert.equal(row.view.memberCount.state, "reported")
  assert.equal((row.view.memberCount as any).value, -1)
  assert.equal(
    (row.view.metadata as any).value.archiveTimestamp.value,
    raw.thread_metadata.archive_timestamp,
  )
  assert.doesNotMatch(JSON.stringify(row.view), /999|not-output/)
  for (
    const item of [
      { ...thread(), owner_id: null },
      { ...thread(), name: null },
      { ...thread(), thread_metadata: null },
      { ...thread(), thread_metadata: { ...thread().thread_metadata, locked: null } },
      { ...thread(), flags: 1 << 17 },
    ]
  ) assert.throws(() => h.snapshotThreadDiscoveryRow(item, ids))
  const noMetadata = { ...thread() } as any
  delete noMetadata.thread_metadata
  assert.equal(h.snapshotThreadDiscoveryRow(noMetadata, ids).view.metadata.state, "omitted")
})

test("thread discovery archive family validation refuses known incompatible parent families", async () => {
  const h = await helper()
  for (const kind of ["private", "joined-private"] as const) {
    for (const parentType of [5, 15, 16] as const) {
      assert.throws(() =>
        h.parseThreadDiscoveryMetadataPage(page([thread("500", 12)]), { ...ids, parentType, kind })
      )
    }
  }
  assert.throws(() =>
    h.parseThreadDiscoveryMetadataPage(page([thread("500", 10)]), {
      ...ids,
      parentType: 0,
      kind: "public",
    })
  )
  assert.throws(() =>
    h.parseThreadSearchResponse({
      status: 200,
      body: { ...page([{ ...thread(), parent_id: "201" }]), total_results: 1 },
    }, { ...ids, parentType: 0, includeStarterMessages: false })
  )
})

test("thread discovery starter projection withholds future message types and preserves all known response types", async () => {
  const h = await helper(),
    request = h.normalizeSearchThreadsRequest({
      ...ids,
      acknowledgeIncidentalStarterContent: true,
      includeStarterMessages: true,
    }),
    digest = h.threadDiscoveryQueryDigest(identity, request)
  const known = [
    0,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
    9,
    10,
    11,
    12,
    14,
    15,
    16,
    17,
    18,
    19,
    20,
    21,
    22,
    23,
    24,
    25,
    26,
    27,
    28,
    29,
    31,
    32,
    36,
    37,
    38,
    39,
    46,
    55,
  ]
  for (const type of [...known, 13, 30, 99]) {
    const sample = h.parseThreadSearchResponse({
      status: 200,
      body: {
        ...page([thread()]),
        total_results: 1,
        first_messages: [{
          ...message(),
          author: { id: "800", username: "author", bot: false, global_name: null },
          attachments: [],
          embeds: [],
          type,
        }],
      },
    }, { ...ids, parentType: 0, includeStarterMessages: true })
    const out = h.projectThreadSearchPage(sample, ["500"], digest, request, 0)
    assert.equal(out.kind, "search")
    if (out.kind !== "search") throw Error("Expected search page")
    if (known.includes(type)) {
      assert.equal(out.firstMessages.messages.length, 1)
      assert.equal(out.firstMessages.messages[0]!.message.type, type)
    } else {
      assert.deepEqual(out.firstMessages.messages, [])
      assert.equal(out.firstMessages.omittedUnboundCount, 0)
      assert.equal((out.firstMessages as any).omittedUnsupportedTypeCount, 1)
      assert.equal(out.coverage.partial, true)
      assert.doesNotMatch(JSON.stringify(out.firstMessages), /"type":(?:13|30|99)/u)
    }
  }
})
