import assert from "node:assert/strict"
import test from "node:test"
import { ScopePolicy } from "../src/policy.js"
import { loadFixtureConfig } from "./config-fixture.js"

const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const OTHER = "200000000000000002"
const target = { id: CHANNEL, guild_id: GUILD, type: 0, parent_id: null }

test("message attachment editing defaults disabled independently of attachment creation", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] }, capabilities: { attachments: true }, scopes: { attachmentChannelIds: [CHANNEL] } })
  assert.equal(config.allowMessageAttachmentEditing, false)
  const policy = new ScopePolicy(config)
  assert.equal(policy.describe().messageAttachmentEditingEnabled, false)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed(target), /disabled/u)
})

test("message attachment editing requires its own exact channel scope and supports no-upload without file roots", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL, OTHER] }, capabilities: { messageAttachmentEditing: true }, scopes: { messageAttachmentEditChannelIds: [CHANNEL] } })
  const policy = new ScopePolicy(config)
  assert.equal(config.allowAttachments, false)
  assert.deepEqual([...config.messageAttachmentEditChannelIds], [CHANNEL])
  assert.equal(policy.describe().messageAttachmentEditingEnabled, true)
  assert.deepEqual(policy.describe().messageAttachmentEditChannelIds, [CHANNEL])
  assert.equal(policy.assertMessageAttachmentEditAllowed(target), GUILD)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed({ ...target, id: OTHER }), /scope/u)
  assert.throws(() => policy.assertChannelAttachmentAllowed(target), /disabled/u)
})

test("message attachment editing capability alone grants no channel", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] }, capabilities: { messageAttachmentEditing: true } })
  const policy = new ScopePolicy(config)
  assert.equal(policy.describe().messageAttachmentEditingEnabled, false)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed(target), /allowlist/u)
})

test("message attachment edit scope remains inside configured reads", () => {
  assert.throws(() => loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] }, capabilities: { messageAttachmentEditing: true }, scopes: { messageAttachmentEditChannelIds: [OTHER] } }), /subset/u)
})

test("message attachment edit exact scope grants no DM or unreadable guild authority", () => {
  const policy = new ScopePolicy(loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] }, capabilities: { messageAttachmentEditing: true }, scopes: { messageAttachmentEditChannelIds: [CHANNEL] } }))
  assert.throws(() => policy.assertMessageAttachmentEditAllowed({ id: CHANNEL, type: 1 }), /guild|direct|scope/u)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed({ ...target, guild_id: "100000000000000002" }), /scope/u)
})

test("message attachment edit authority copies its exact scope and accepts only literal true", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL, OTHER] }, capabilities: { messageAttachmentEditing: true }, scopes: { messageAttachmentEditChannelIds: [CHANNEL] } })
  const policy = new ScopePolicy(config)
  ;(config.messageAttachmentEditChannelIds as Set<string>).add(OTHER)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed({ ...target, id: OTHER }), /scope/u)
  assert.deepEqual(policy.describe().messageAttachmentEditChannelIds, [CHANNEL])
  for (const value of ["false", "true", 1, {}, []]) {
    const denied = new ScopePolicy({ ...config, allowMessageAttachmentEditing: value as never })
    assert.equal(denied.describe().messageAttachmentEditingEnabled, false)
    assert.throws(() => denied.assertMessageAttachmentEditAllowed(target), /disabled/u)
  }
})

test("message attachment edit policy rejects malformed or overfull directly supplied scope", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL] } })
  for (const selected of [new Set(["0"]), new Set(["0200000000000000001"]), new Set(["18446744073709551616"]), new Set(Array.from({ length: 1001 }, (_, i) => String(i + 1)))]) {
    assert.throws(() => new ScopePolicy({ ...config, allowMessageAttachmentEditing: true, messageAttachmentEditChannelIds: selected }), /scope|canonical|allowlist/u)
  }
})

test("message attachment edit threads require their own exact ID even under inherited generic write policy", () => {
  const config = loadFixtureConfig({ token: "synthetic-test-token", readScope: { channelIds: [CHANNEL, OTHER] }, threads: { reads: "inherit", messageWrites: "inherit" }, capabilities: { messageAttachmentEditing: true }, scopes: { messageAttachmentEditChannelIds: [CHANNEL] } })
  const policy = new ScopePolicy(config)
  const thread = { ...target, id: OTHER, type: 11, parent_id: CHANNEL }
  assert.equal(policy.assertChannelReadable(thread), GUILD)
  assert.throws(() => policy.assertMessageAttachmentEditAllowed(thread), /scope/u)
  const allowed = new ScopePolicy({ ...config, messageAttachmentEditChannelIds: new Set([OTHER]) })
  assert.equal(allowed.assertMessageAttachmentEditAllowed(thread), GUILD)
})
