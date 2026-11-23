import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { ProfileError } from "../src/errors.js"
import { activateProfile, createConnectorProfile, parseConnectorProfile, saveProfile } from "../src/profile.js"

const CHANNEL = "200000000000000001", GUILD = "100000000000000001"
const BASE = { applicationId: "900000000000000001", botId: "900000000000000002", guildIds: [GUILD], channelIds: [CHANNEL], name: "attachment-edit-profile", credentialVariable: "DISCORD_ATTACHMENT_PROFILE_TEST_TOKEN", toolsets: ["connector", "messages", "attachments"] as const, toolSurface: "progressive" as const }

test("portable profiles reject enabled attachment-edit authority through creation and direct parsing", () => {
  const input = { ...BASE, capabilities: { messageAttachmentEditing: true } }
  const privateConfig = createConnectorConfigDocument(input)
  assert.equal(privateConfig.capabilities.messageAttachmentEditing, true)
  for (const run of [() => createConnectorProfile(input), () => parseConnectorProfile(privateConfig)]) assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ProfileError); assert.match(error.message, /outside portable profiles/u); return true
  })
})

test("portable profiles reject any own attachment-edit scope including empty with omitted or disabled capability", () => {
  for (const ids of [[], [CHANNEL]]) for (const capabilities of [{}, { messageAttachmentEditing: false }]) {
    const input = { ...BASE, capabilities, scopes: { messageAttachmentEditChannelIds: ids } }, privateConfig = createConnectorConfigDocument(input)
    assert.equal(Object.hasOwn(privateConfig.scopes, "messageAttachmentEditChannelIds"), true)
    assert.throws(() => createConnectorProfile(input), /outside portable profiles/u)
    assert.throws(() => parseConnectorProfile(privateConfig), /outside portable profiles/u)
  }
})

test("portable read-only profile canonical output and explicit disabled capability remain stable", () => {
  const baseline = createConnectorProfile(BASE), serialized = JSON.stringify(baseline)
  assert.equal(Object.hasOwn(baseline.capabilities, "messageAttachmentEditing"), false)
  assert.equal(Object.hasOwn(baseline.scopes, "messageAttachmentEditChannelIds"), false)
  assert.equal(JSON.stringify(parseConnectorProfile(baseline)), serialized)
  assert.deepEqual(createConnectorProfile({ ...BASE, capabilities: { messageAttachmentEditing: false } }), { ...baseline, capabilities: { messageAttachmentEditing: false } })
  assert.deepEqual(baseline.readScope.guildIds, [GUILD]); assert.deepEqual(baseline.readScope.channelIds, [CHANNEL])
})

test("activated read-only profiles cannot acquire attachment-edit capability or scopes from ambient policy", async context => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "attachment-edit-profile-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  await saveProfile(createConnectorProfile(BASE), { directory: root })
  const environment = { [BASE.credentialVariable]: "synthetic-offline-profile-token" }, active = await activateProfile(BASE.name, { directory: root, environment })
  assert.equal(active.config.allowMessageAttachmentEditing, false)
  assert.deepEqual([...active.config.messageAttachmentEditChannelIds], [])
  assert.equal(active.config.expectedApplicationId, BASE.applicationId); assert.equal(active.config.expectedBotId, BASE.botId)
  for (const [variable, value] of [["GUILDCONTROL_MESSAGE_ATTACHMENT_EDITING", "true"], ["GUILDCONTROL_MESSAGE_ATTACHMENT_EDIT_CHANNEL_IDS", CHANNEL]]) await assert.rejects(activateProfile(BASE.name, { directory: root, environment: { ...environment, [variable!]: value } }), /undeclared environment variables/u)
})
