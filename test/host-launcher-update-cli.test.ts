import assert from "node:assert/strict"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { parseCliArguments, runCli } from "../src/cli.js"
import { createConnectorConfigDocument } from "../src/config-document.js"
import { CONNECTOR_VERSION } from "../src/constants.js"

const base = ["host", "plan", "--update-launcher", "--adapter", "codex", "--npx", "--config", "/configuration/policy.json"]
test("launcher CLI requires explicit mode, exact selectors and independent release/timeout options", () => {
  const parsed = parseCliArguments([...base, "--release-source=registry-latest", "--timeout=insert-if-missing", "--"])
  assert.equal(parsed.command, "host")
  assert.equal("updateLauncher" in parsed && parsed.updateLauncher, true)
  assert.equal("releaseSource" in parsed && parsed.releaseSource, "registry-latest")
  assert.equal("timeoutMode" in parsed && parsed.timeoutMode, "insert-if-missing")
  assert.equal("hostFile" in parsed, false)
  const explicit = parseCliArguments(["host", "plan", "--update-launcher", "--adapter=codex", "--npx", "--config=/configuration/policy.json", "--host-file=/private/config.toml"])
  assert.equal("hostFile" in explicit && explicit.hostFile, "/private/config.toml")
  for (const args of [
    [...base, "--update-launcher"], [...base, "--timeout=preserve", "--timeout", "preserve"], [...base, "--release-source=custom"], [...base, "--release-source="], [...base, "--timeout"], [...base, "--", "--json"], [...base, "--", "--help"], [...base, "--npx=true"], [...base, "--target-version=99.0.0"], [...base, "--confirm=x"],
    base.filter(value => value !== "--npx"), base.map(value => value === "codex" ? "cursor" : value), base.map(value => value === "plan" ? "generate" : value), [...base.filter(value => value !== "--update-launcher"), "--host-file", "/private/config.toml", "--timeout", "preserve"],
  ]) assert.throws(() => parseCliArguments(args))
})
test("launcher CLI default target, offline plan/apply and human/JSON reports use actual isolated files", async context => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "guildcontrol-launcher-cli-")))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const config = join(directory, "policy.json"), host = join(directory, "config.toml")
  const document = createConnectorConfigDocument({ applicationId: "100000000000000001", botId: "200000000000000001", credentialVariable: "DISCORD_CLI_UPDATE_TOKEN", guildIds: ["300000000000000001"], name: "cli-policy", toolsets: ["connector", "guilds"], toolSurface: "progressive" })
  await writeFile(config, JSON.stringify(document) + "\n", { mode: 0o600 })
  const original = `[mcp_servers.discord]\ncommand = "npx"\nargs = ["--yes", "guildctl@1.0.0", "serve", "--config", ${JSON.stringify(config)}]\n`
  await writeFile(host, original, { mode: 0o600 })
  let stdout = "", stderr = "", fetches = 0
  const oldFetch = globalThis.fetch
  globalThis.fetch = (() => { fetches++; throw new Error("Unexpected network") }) as typeof fetch
  context.after(() => { globalThis.fetch = oldFetch })
  const invoke = async (args: string[]) => {
    stdout = ""; stderr = ""
    return runCli({ args, environment: { CODEX_HOME: directory }, stdout: { write: value => { stdout += value; return true } }, stderr: { write: value => { stderr += value; return true } } })
  }
  const args = ["host", "plan", "--update-launcher", "--adapter", "codex", "--npx", "--config", config]
  assert.equal(await invoke([...args, "--json"]), 0)
  assert.equal(stderr, "")
  const report = JSON.parse(stdout) as { planDigest: string; targetSource: string; confirmation: { requiredValue: string } }
  assert.equal(report.targetSource, "codex-home")
  assert.equal(stdout.includes(directory), false)
  assert.equal(await readFile(host, "utf8"), original)
  assert.equal(await invoke(args), 0)
  assert.match(stdout, /Release source: installed; registry checked: no/)
  assert.match(stdout, /Timeout: leave-absent/)
  assert.equal(await invoke([...args.map(value => value === "plan" ? "apply" : value), "--plan-digest", report.planDigest, "--confirm", report.confirmation.requiredValue, "--json"]), 0)
  assert.equal(JSON.parse(stdout).status, "applied")
  assert.match(await readFile(host, "utf8"), new RegExp(`guildctl@${CONNECTOR_VERSION.replaceAll(".", "\\.")}`))
  assert.equal(fetches, 0)
  assert.equal(await invoke(["host", "plan", "--adapter", "codex", "--npx", "--config", config, "--host-file", host, "--json"]), 2)
  assert.match(stdout, /cannot be installed as JSON/)
  assert.equal(stderr, "")
})
