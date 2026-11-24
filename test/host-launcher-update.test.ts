import assert from "node:assert/strict"
import { chmod, link, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { CONNECTOR_VERSION } from "../src/constants.js"
import { createHostActivationPlan } from "../src/host-activation.js"
import { createStdioLaunchDescriptor } from "../src/operator.js"
import { applyHostLauncherUpdate, planHostLauncherUpdate, resolveHostLauncherTarget } from "../src/host-launcher-update.js"

const NAME = "discord-update"
const POLICY = "/configuration/launcher-policy.json"
const PRIVATE = "private-unrelated-host-value"
function activation() {
  const document = createConnectorConfigDocument({ applicationId: "100000000000000001", botId: "200000000000000001", credentialVariable: "DISCORD_UPDATE_TOKEN", guildIds: ["300000000000000001"], name: "update-policy", toolsets: ["connector", "guilds"], toolSurface: "progressive" })
  return createHostActivationPlan({ document, launch: createStdioLaunchDescriptor({ applicationId: document.identity.applicationId, botId: document.identity.botId, command: "npx", args: ["--yes", `guildctl@${CONNECTOR_VERSION}`, "serve"], config: { document, file: POLICY }, serverName: NAME }), source: { kind: "config", file: POLICY } })
}
function text(version = "1.0.0") { return `private_setting = "${PRIVATE}"\n[mcp_servers.${NAME}]\ncommand = "npx"\nargs = ["--yes", "guildctl@${version}", "serve", "--config", "${POLICY}"]\n` }
async function fixture(context: test.TestContext, version = "1.0.0") {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-launcher-update-")))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, "config.toml")
  await writeFile(file, text(version), { mode: 0o600 })
  return { file, directory, target: resolveHostLauncherTarget({ file }) }
}
test("reviewed launcher update preserves exact unrelated bytes, retains backup and verifies artifact-free noop", async context => {
  const { file, directory, target } = await fixture(context)
  const original = await readFile(file)
  const options = { target }
  const plan = await planHostLauncherUpdate(activation(), options)
  assert.equal(plan.change.pin, "update")
  assert.equal(plan.change.timeout, "leave-absent")
  assert.equal(plan.release.source, "installed")
  assert.equal(plan.privacy.networkContacted, false)
  assert.equal(JSON.stringify(plan).includes(directory), false)
  assert.equal(JSON.stringify(plan).includes(POLICY), false)
  assert.equal(JSON.stringify(plan).includes(PRIVATE), false)
  assert.deepEqual(await planHostLauncherUpdate(activation(), options), plan)
  await assert.rejects(applyHostLauncherUpdate(activation(), { ...options, confirmation: "wrong", planDigest: plan.planDigest }), /confirmation/)
  assert.deepEqual(await readFile(file), original)
  const applied = await applyHostLauncherUpdate(activation(), { ...options, confirmation: NAME, planDigest: plan.planDigest })
  assert.equal(applied.status, "applied")
  assert.equal(applied.verification, "exact-selected-launcher-and-bytes")
  assert.equal(applied.privacy.hostPathReturned, true)
  assert.ok(applied.backup.file)
  assert.deepEqual(await readFile(applied.backup.file), original)
  assert.equal(await readFile(file, "utf8"), text(CONNECTOR_VERSION))
  const noop = await planHostLauncherUpdate(activation(), options)
  const files = await readdir(directory)
  assert.equal(noop.change.writeRequired, false)
  const unchanged = await applyHostLauncherUpdate(activation(), { ...options, confirmation: NAME, planDigest: noop.planDigest })
  assert.equal(unchanged.status, "unchanged")
  assert.deepEqual(unchanged.backup, { created: false })
  assert.deepEqual(await readdir(directory), files)
})
test("launcher timeout insertion is independently reviewed and stale bytes or intent cannot reuse approval", async context => {
  const { file, target } = await fixture(context, CONNECTOR_VERSION)
  const preserve = await planHostLauncherUpdate(activation(), { target })
  const insert = await planHostLauncherUpdate(activation(), { target, timeoutMode: "insert-if-missing" })
  assert.notEqual(insert.planDigest, preserve.planDigest)
  assert.equal(insert.change.timeout, "insert")
  await assert.rejects(applyHostLauncherUpdate(activation(), { target, confirmation: NAME, planDigest: insert.planDigest }), /changed after review/)
  await writeFile(file, text(CONNECTOR_VERSION).replace(PRIVATE, "changed-value"))
  await assert.rejects(applyHostLauncherUpdate(activation(), { target, timeoutMode: "insert-if-missing", confirmation: NAME, planDigest: insert.planDigest }), /changed after review/)
  const fresh = await planHostLauncherUpdate(activation(), { target, timeoutMode: "insert-if-missing" })
  await applyHostLauncherUpdate(activation(), { target, timeoutMode: "insert-if-missing", confirmation: NAME, planDigest: fresh.planDigest })
  assert.match(await readFile(file, "utf8"), /tool_timeout_sec = 180/)
})
test("launcher registry target drift invalidates approval while lookup timestamps do not", async context => {
  const { file, target } = await fixture(context)
  let version = CONNECTOR_VERSION, second = 0, requests = 0
  const releaseOptions = { fetchImplementation: (async () => { requests++; return new Response(JSON.stringify({ name: "guildctl", version })) }) as typeof fetch, clock: () => new Date(Date.UTC(2026, 0, 1, 0, 0, second++)) }
  const options = { target, releaseSource: "registry-latest" as const, releaseOptions }
  const first = await planHostLauncherUpdate(activation(), options)
  const again = await planHostLauncherUpdate(activation(), options)
  assert.equal(first.planDigest, again.planDigest)
  assert.notEqual(first.release.checkedAt, again.release.checkedAt)
  assert.equal(first.privacy.networkContacted, true)
  version = "99.0.0"
  await assert.rejects(applyHostLauncherUpdate(activation(), { ...options, confirmation: NAME, planDigest: first.planDigest }), /changed after review/)
  assert.equal(await readFile(file, "utf8"), text())
  assert.equal(requests, 3)
})
test("launcher selection captures target, activation and options before registry await", async context => {
  const { target, file } = await fixture(context)
  let complete!: (response: Response) => void
  const activationValue = JSON.parse(JSON.stringify(activation())) as ReturnType<typeof activation>
  const mutableTarget = { ...target }
  const options = { target: mutableTarget, releaseSource: "registry-latest" as const, timeoutMode: "preserve" as "preserve" | "insert-if-missing", releaseOptions: { fetchImplementation: (() => new Promise<Response>(resolve => { complete = resolve })) as typeof fetch } }
  const pending = planHostLauncherUpdate(activationValue, options)
  mutableTarget.file = "/must-not-read/private.toml"
  options.timeoutMode = "insert-if-missing"
  activationValue.launch.args[1] = "guildctl@99.0.0"
  complete(new Response(JSON.stringify({ name: "guildctl", version: CONNECTOR_VERSION })))
  const plan = await pending
  assert.equal(plan.change.timeout, "leave-absent")
  assert.equal(plan.targetSource, "explicit")
  assert.equal(await readFile(file, "utf8"), text())
})
test("launcher unsafe files refuse without leaking paths or unrelated values", async context => {
  const { file, directory, target } = await fixture(context)
  await link(file, join(directory, "managed-link"))
  await assert.rejects(planHostLauncherUpdate(activation(), { target }), error => {
    assert.ok(error instanceof Error)
    assert.equal(JSON.stringify(error).includes(directory), false)
    assert.equal(error.message.includes(PRIVATE), false)
    assert.equal(Object.hasOwn(error, "cause"), false)
    return true
  })
  await rm(join(directory, "managed-link"))
  await chmod(file, 0o644)
  await assert.rejects(planHostLauncherUpdate(activation(), { target }))
  assert.deepEqual(await readdir(directory), ["config.toml"])
})
test("launcher target selection uses only explicit file or one captured default and refuses invalid overrides", () => {
  assert.deepEqual(resolveHostLauncherTarget({ file: "/safe/explicit.toml", codexHome: "invalid", homeDirectory: "/home/user" }), { file: "/safe/explicit.toml", source: "explicit" })
  assert.deepEqual(resolveHostLauncherTarget({ codexHome: "/safe/codex", homeDirectory: "/home/user" }), { file: "/safe/codex/config.toml", source: "codex-home" })
  assert.deepEqual(resolveHostLauncherTarget({ homeDirectory: "/home/user" }), { file: "/home/user/.codex/config.toml", source: "user-home" })
  for (const codexHome of ["", "relative", "/safe/../unsafe", " /safe "]) assert.throws(() => resolveHostLauncherTarget({ codexHome, homeDirectory: "/home/user" }))
})
