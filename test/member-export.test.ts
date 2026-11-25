import assert from "node:assert/strict"
import test from "node:test"
import { normalizeMemberExportRequest, projectMemberExportPage } from "../src/member-export.js"

test("export selectors own exact positive uint64 IDs and finite integer bounds", () => {
  const value = { guildId: "18446744073709551615" }
  const request = normalizeMemberExportRequest(value)
  assert.deepEqual(request, { ...value, memberLimit: 1000, pageLimit: 10, maxBytes: 262144 })
  assert.ok(Object.isFrozen(request))
  for (
    const invalid of [
      { guildId: "0" },
      { guildId: "18446744073709551616" },
      { afterUserId: undefined },
      { afterUserId: "01" },
      { memberLimit: 0 },
      { memberLimit: 10001 },
      { memberLimit: 1.5 },
      { pageLimit: 0 },
      { pageLimit: 11 },
      { maxBytes: 8191 },
      { maxBytes: 2097153 },
      { path: "/private" },
      { [Symbol()]: true },
    ]
  ) {
    assert.throws(() => normalizeMemberExportRequest({ ...value, ...invalid }), /member export request/i)
  }
  assert.throws(() =>
    normalizeMemberExportRequest({
      get guildId() {
        return assert.fail("getter invoked")
      },
    }), /member export request/i)
})

test("native page owns only ID and state, preserving precision, absence, null and false", () => {
  const record = {
    user: { id: "12", bot: false, username: "private" },
    roles: ["10", "2"],
    joined_at: "2024-02-29T03:04:05.123456+02:00",
    communication_disabled_until: null,
  }
  const result = projectMemberExportPage([record, { user: { id: "9" }, roles: [], pending: false }], "1", "8", 3)
  record.roles.reverse()
  assert.deepEqual(result, [
    {
      userId: "9",
      roleIds: [],
      bot: null,
      joinedAt: { state: "unreported" },
      pending: false,
      timeoutUntil: { state: "unreported" },
    },
    {
      userId: "12",
      roleIds: ["2", "10"],
      bot: false,
      joinedAt: { state: "reported", value: record.joined_at },
      pending: null,
      timeoutUntil: { state: "reported", value: null },
    },
  ])
  for (
    const override of [
      { user: { id: "8" } },
      { guild_id: "3" },
      { guild: { id: "2" } },
      { userId: "13" },
      { user_id: null },
      { roles: undefined },
      { roles: ["2", "2"] },
      { user: { id: "12", bot: null } },
      { pending: null },
      { joined_at: "2023-02-29T00:00:00Z" },
      { communication_disabled_until: "private" },
    ]
  ) {
    assert.throws(() => projectMemberExportPage([{ ...record, ...override }], "1", "8", 3))
  }
  assert.throws(() => projectMemberExportPage([record, record], "1", undefined, 3))
  assert.throws(() => projectMemberExportPage([record, record], "1", undefined, 1))
})
