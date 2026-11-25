import assert from "node:assert/strict"
import test from "node:test"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"

const GUILD = "100", PARENT = "200", THREAD = "600", HOOK = "300", OTHER = "900"
const credentialRoot = realpathSync(mkdtempSync(join(tmpdir(), "webhook-thread-change-policy-")))
test.after(() => rmSync(credentialRoot, { recursive: true, force: true }))
const env = { DISCORD_WEBHOOK_CHANGE_POLICY_TOKEN: "synthetic-policy-token" }
function document(edit = true, deletion = true) {
  return createConnectorConfigDocument({ name: "thread-message-changes", applicationId: "500", botId: "400", credentialVariable: "DISCORD_WEBHOOK_CHANGE_POLICY_TOKEN", guildIds: [GUILD], channelIds: [PARENT, THREAD, OTHER], toolsets: ["webhooks"], toolSurface: "full", capabilities: { webhookThreadAudit: true, webhookThreadPublications: true, webhookThreadEdits: edit, webhookThreadDeletions: deletion, deletions: deletion }, scopes: { webhookThreadGuildIds: [GUILD], webhookThreadParentChannelIds: [PARENT], webhookThreadWebhookIds: [HOOK], webhookThreadIds: [THREAD], webhookPublicationThreadIds: [THREAD], webhookThreadEditIds: [THREAD], webhookThreadDeleteIds: [THREAD], deleteChannelIds: [THREAD] }, storage: { webhookCredentialRoot: credentialRoot } })
}
function config(edit = true, deletion = true) { return loadConnectorConfigDocument(document(edit, deletion), env) }

test("thread message changes do not inherit publication grants and edit never grants deletion", () => {
  const value = config(false, false), policy = new ScopePolicy(value)
  assert.equal(value.allowWebhookThreadEdits, false)
  assert.equal(value.allowWebhookThreadDeletions, false)
  assert.doesNotThrow(() => policy.assertWebhookThreadPublicationAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.throws(() => policy.assertWebhookThreadEditAllowed(GUILD, PARENT, HOOK, THREAD), /disabled/u)
  assert.throws(() => policy.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD), /disabled/u)
  const edit = new ScopePolicy(config(true, false))
  assert.doesNotThrow(() => edit.assertWebhookThreadEditAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.throws(() => edit.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD), /disabled/u)
})

test("thread message changes enforce every exact route and the independent global deletion scope", () => {
  const policy = new ScopePolicy(config())
  assert.doesNotThrow(() => policy.assertWebhookThreadEditAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.doesNotThrow(() => policy.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD))
  for (const route of [[OTHER, PARENT, HOOK, THREAD], [GUILD, OTHER, HOOK, THREAD], [GUILD, PARENT, OTHER, THREAD], [GUILD, PARENT, HOOK, OTHER]]) {
    assert.throws(() => policy.assertWebhookThreadEditAllowed(route[0]!, route[1]!, route[2]!, route[3]!))
    assert.throws(() => policy.assertWebhookThreadDeleteAllowed(route[0]!, route[1]!, route[2]!, route[3]!))
  }
  assert.equal(policy.describe().webhookThreadEditsEnabled, true)
  assert.equal(policy.describe().webhookThreadDeletionsEnabled, true)
  const disabled = new ScopePolicy({ ...config(), allowDeletions: false })
  assert.throws(() => disabled.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD), /deletion.*disabled/u)
  const outside = new ScopePolicy({ ...config(), deleteChannelIds: new Set([OTHER]) })
  assert.throws(() => outside.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD), /deletion.*scope|deletion.channel/u)
})

test("thread change configuration rejects scopes outside read boundaries or global deletion authority", () => {
  const value = document()
  for (const scope of ["webhookThreadEditIds", "webhookThreadDeleteIds"] as const) {
    assert.throws(() => loadConnectorConfigDocument({ ...value, scopes: { ...value.scopes, [scope]: [OTHER] } }, env), /subset/u)
    for (const id of ["0", "0600", "18446744073709551616"]) assert.throws(() => loadConnectorConfigDocument({ ...value, scopes: { ...value.scopes, [scope]: [id] } }, env))
    assert.throws(() => loadConnectorConfigDocument({ ...value, scopes: { ...value.scopes, [scope]: [] } }, env), /requires/u)
  }
  assert.throws(() => loadConnectorConfigDocument({ ...value, capabilities: { ...value.capabilities, webhookThreadAudit: false } }, env), /requires/u)
  assert.throws(() => loadConnectorConfigDocument({ ...value, capabilities: { ...value.capabilities, deletions: false } }, env), /deletion|requires/u)
  assert.throws(() => loadConnectorConfigDocument({ ...value, scopes: { ...value.scopes, deleteChannelIds: [OTHER] } }, env), /subset|deletion/u)
})

test("thread change profile grants and even empty write selectors remain private", () => {
  const value = createConnectorConfigDocument({ name: "portable-disabled", applicationId: "500", botId: "400", credentialVariable: "DISCORD_WEBHOOK_CHANGE_POLICY_TOKEN", guildIds: [GUILD], channelIds: [PARENT, THREAD], toolsets: ["webhooks"], toolSurface: "full" })
  assert.doesNotThrow(() => parseConnectorProfile(value))
  for (const capability of ["webhookThreadEdits", "webhookThreadDeletions"] as const) assert.throws(() => parseConnectorProfile({ ...value, storage: {}, capabilities: { ...value.capabilities, webhookThreadAudit: false, webhookThreadPublications: false, [capability]: true } }))
  for (const scope of ["webhookThreadEditIds", "webhookThreadDeleteIds"] as const) assert.throws(() => parseConnectorProfile({ ...value, storage: {}, capabilities: { ...value.capabilities, webhookThreadAudit: false, webhookThreadPublications: false }, scopes: { [scope]: [] } }))
})

test("thread change policy rejects truthy grants and never invokes selected scope accessors", () => {
  for (const capability of ["allowWebhookThreadEdits", "allowWebhookThreadDeletions"] as const) {
    for (const wrong of [1, "true", {}, []]) {
      const policy = new ScopePolicy({ ...config(), [capability]: wrong as never })
      const action = capability === "allowWebhookThreadEdits" ? policy.assertWebhookThreadEditAllowed.bind(policy) : policy.assertWebhookThreadDeleteAllowed.bind(policy)
      assert.throws(() => action(GUILD, PARENT, HOOK, THREAD))
    }
  }
  for (const scope of ["webhookThreadEditIds", "webhookThreadDeleteIds"] as const) {
    let invoked = 0
    const value = config()
    Object.defineProperty(value, scope, { get() { invoked++; throw Error("private selected scope") } })
    const policy = new ScopePolicy(value)
    const action = scope === "webhookThreadEditIds" ? policy.assertWebhookThreadEditAllowed.bind(policy) : policy.assertWebhookThreadDeleteAllowed.bind(policy)
    assert.throws(() => action(GUILD, PARENT, HOOK, THREAD))
    assert.equal(invoked, 0)
  }
})

test("thread edit deletion and global deletion scope revocation remain live", () => {
  const value = config(), policy = new ScopePolicy(value)
  ;(value.webhookThreadEditIds as Set<string>).clear()
  assert.throws(() => policy.assertWebhookThreadEditAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.doesNotThrow(() => policy.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD))
  ;(value.deleteChannelIds as Set<string>).clear()
  assert.throws(() => policy.assertWebhookThreadDeleteAllowed(GUILD, PARENT, HOOK, THREAD))
  assert.equal(policy.describe().webhookThreadEditsEnabled, false)
  assert.equal(policy.describe().webhookThreadDeletionsEnabled, false)
})
