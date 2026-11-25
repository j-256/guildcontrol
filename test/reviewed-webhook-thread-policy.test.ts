import assert from "node:assert/strict"
import test from "node:test"
import { mkdtempSync, rmSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createConnectorConfigDocument, type ConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"
import { guildChannelLayoutGuildIds } from "../src/guild-channel-evidence.js"

const GUILD = "100", PARENT = "200", THREAD = "300", HOOK = "400", OTHER = "900"
const credentialRoot = realpathSync(mkdtempSync(join(tmpdir(), "webhook-thread-policy-")))
test.after(() => rmSync(credentialRoot, { recursive: true, force: true }))
const ENV = { DISCORD_WEBHOOK_THREAD_POLICY_TOKEN: "synthetic-thread-policy-token" }
function document(write = false, writeThreads?: readonly string[], writeParents?: readonly string[]): ConnectorConfigDocument {
  return createConnectorConfigDocument({ name: "webhook-threads", applicationId: "500", botId: "600", credentialVariable: "DISCORD_WEBHOOK_THREAD_POLICY_TOKEN", guildIds: [GUILD, OTHER], channelIds: [PARENT, THREAD, OTHER], toolsets: ["webhooks"], toolSurface: "full", capabilities: { webhookThreadAudit: true, webhookThreadPublications: write }, scopes: { webhookThreadGuildIds: [GUILD], webhookThreadParentChannelIds: [PARENT], webhookThreadWebhookIds: [HOOK], webhookThreadIds: [THREAD], ...(writeThreads === undefined ? {} : { webhookPublicationThreadIds: writeThreads }), ...(writeParents === undefined ? {} : { webhookPostParentChannelIds: writeParents }) } })
}
function config(write = false, threads: readonly string[] = [THREAD], parents: readonly string[] = [PARENT]) {
  const value = document(write, threads, parents)
  return loadConnectorConfigDocument({ ...value, storage: { webhookCredentialRoot: credentialRoot } }, ENV)
}

test("webhook thread grants default off and do not inherit ordinary webhook delivery", () => {
  const doc = createConnectorConfigDocument({ name: "old-webhooks", applicationId: "500", botId: "600", credentialVariable: "DISCORD_WEBHOOK_THREAD_POLICY_TOKEN", guildIds: [GUILD], channelIds: [PARENT], toolsets: ["webhooks"], toolSurface: "full", capabilities: { webhookMessageAudit: true, webhookMessageDelivery: true }, scopes: { webhookMessageChannelIds: [PARENT] }, storage: { webhookCredentialRoot: credentialRoot } })
  const value = loadConnectorConfigDocument(doc, ENV), policy = new ScopePolicy(value)
  assert.equal(value.allowWebhookThreadAudit, false)
  assert.equal(value.allowWebhookThreadPublications, false)
  assert.throws(() => policy.assertWebhookThreadParentReadable(GUILD, PARENT, HOOK), /disabled/u)
  assert.deepEqual([...guildChannelLayoutGuildIds(config(true))], [])
})

test("webhook threads enforce exact parent hook guild thread read and separate write scopes", () => {
  const policy = new ScopePolicy(config())
  assert.doesNotThrow(() => policy.assertWebhookThreadParentReadable(GUILD, PARENT, HOOK))
  assert.doesNotThrow(() => policy.assertWebhookThreadMessageReadable(GUILD, PARENT, HOOK, THREAD))
  assert.throws(() => policy.assertWebhookThreadPublicationAllowed(GUILD, PARENT, HOOK, THREAD), /disabled/u)
  const enabled = new ScopePolicy(config(true))
  assert.doesNotThrow(() => enabled.assertWebhookThreadPublicationAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.doesNotThrow(() => enabled.assertWebhookPostCreationAllowed(GUILD, PARENT, HOOK))
  for (const [guild, parent, hook, thread] of [[OTHER, PARENT, HOOK, THREAD], [GUILD, OTHER, HOOK, THREAD], [GUILD, PARENT, OTHER, THREAD], [GUILD, PARENT, HOOK, OTHER]]) assert.throws(() => enabled.assertWebhookThreadPublicationAllowed(guild!, parent!, hook!, thread!))
  assert.equal(enabled.describe().webhookThreadPublicationsEnabled, true)
})

test("webhook thread configuration requires dedicated read and applicable exact write targets", () => {
  assert.throws(() => config(true, [], []), /webhook.*requires/u)
  assert.throws(() => config(true, [OTHER]), /webhook.*subset/u)
  assert.throws(() => config(true, [], [OTHER]), /webhook.*subset/u)
  const value = document(true, [THREAD])
  assert.throws(() => loadConnectorConfigDocument({ ...value, capabilities: { ...value.capabilities, webhookThreadAudit: false } }, ENV), /webhook.*requires/u)
  assert.doesNotThrow(() => config(true, [], [PARENT]))
  assert.doesNotThrow(() => config(true, [THREAD], []))
  for (const id of ["0", "0300", "18446744073709551616"]) assert.throws(() => config(true, [id]))
})

test("webhook thread exact scopes cannot widen ordinary guild or parent read boundaries", () => {
  const value = document()
  assert.throws(() => loadConnectorConfigDocument({ ...value, readScope: { ...value.readScope, guildIds: [OTHER] } }, ENV), /subset/u)
  assert.throws(() => loadConnectorConfigDocument({ ...value, readScope: { ...value.readScope, channelIds: [THREAD] } }, ENV), /subset/u)
})

test("webhook thread profiles preserve read selectors but cannot activate private credential custody", () => {
  const read = document()
  const disabled = { ...read, capabilities: { ...read.capabilities, webhookThreadAudit: false } }
  assert.equal(loadConnectorConfigDocument(parseConnectorProfile(disabled), ENV).allowWebhookThreadAudit, false)
  assert.throws(() => loadConnectorConfigDocument(read, ENV), /webhookCredentialRoot/u)
  assert.throws(() => parseConnectorProfile(read), /private local/u)
  assert.throws(() => parseConnectorProfile({ ...disabled, capabilities: { ...disabled.capabilities, webhookThreadPublications: true } }), /private local/u)
  for (const ids of [[], [THREAD]]) assert.throws(() => parseConnectorProfile({ ...disabled, scopes: { ...disabled.scopes, webhookPublicationThreadIds: ids } }), /outside portable profiles|private local/u)
  for (const ids of [[], [PARENT]]) assert.throws(() => parseConnectorProfile({ ...disabled, scopes: { ...disabled.scopes, webhookPostParentChannelIds: ids } }), /outside portable profiles|private local/u)
})

test("webhook thread policy rejects truthy gates and scope accessors without invoking them", () => {
  for (const gate of [1, "true", {}, []]) {
    const read = new ScopePolicy({ ...config(true), allowWebhookThreadAudit: gate as never })
    assert.throws(() => read.assertWebhookThreadParentReadable(GUILD, PARENT, HOOK))
    const write = new ScopePolicy({ ...config(true), allowWebhookThreadPublications: gate as never })
    assert.throws(() => write.assertWebhookPostCreationAllowed(GUILD, PARENT, HOOK))
  }
  let called = 0
  const value = config(true)
  Object.defineProperty(value, "webhookThreadWebhookIds", { get() { called++; throw Error("private scope getter") } })
  const policy = new ScopePolicy(value)
  assert.throws(() => policy.assertWebhookThreadParentReadable(GUILD, PARENT, HOOK))
  assert.equal(called, 0)
})

test("webhook thread policy observes in-place read and write revocation", () => {
  const value = config(true), policy = new ScopePolicy(value)
  ;(value.webhookPublicationThreadIds as Set<string>).clear()
  assert.throws(() => policy.assertWebhookThreadPublicationAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.doesNotThrow(() => policy.assertWebhookPostCreationAllowed(GUILD, PARENT, HOOK))
  ;(value.webhookThreadWebhookIds as Set<string>).clear()
  assert.throws(() => policy.assertWebhookPostCreationAllowed(GUILD, PARENT, HOOK))
  assert.equal(policy.describe().webhookThreadAuditEnabled, false)
})

test("webhook thread opaque webhook scopes require canonical positive IDs", () => {
  for (const id of ["0", "0400", "18446744073709551616"]) {
    const value = document()
    assert.throws(() => loadConnectorConfigDocument({ ...value, scopes: { ...value.scopes, webhookThreadWebhookIds: [id] }, storage: { webhookCredentialRoot: credentialRoot } }, ENV), /canonical/u)
  }
})
