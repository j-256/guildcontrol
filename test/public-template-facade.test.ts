import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const CODE = "Private_template_facade_code"
const TOKEN = "synthetic-template-facade-token"
const REF = `ptemplate_hmac_sha256_${"a".repeat(64)}`
function config(enabled = false, files: readonly string[] = []) { return loadFixtureConfig({ token: TOKEN, capabilities: { publicTemplateAudit: enabled }, storage: { publicTemplateCodeFiles: files } }) }
function raw(code: string) { return { code, usage_count: 1, is_dirty: false, serialized_source_guild: { roles: [{ id: 0, name: CODE, permissions: "0" }, { id: 1, name: TOKEN, permissions: "0" }], channels: [] } } }
test("public template facade denies before source resolution, options callbacks or managed identity I/O", async () => {
  let calls = 0, callbacks = 0
  const service = new ConnectorService({ config: config(false, ["/private/nonexistent-source"]), publicTemplateClient: { getTemplate: async () => { calls++; throw Error(CODE) } }, clientOptions: { fetchImplementation: async () => { calls++; throw Error(TOKEN) } } })
  assert.equal(typeof service.listPublicTemplateSources, "function")
  const options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; throw Error(CODE) } })
  await assert.rejects(service.listPublicTemplateSources(options), error => { for (const forbidden of [CODE, TOKEN, "nonexistent-source"]) assert.equal(String(error).includes(forbidden), false); return true })
  await assert.rejects(service.inspectPublicGuildTemplate(REF, options))
  assert.equal(calls, 0); assert.equal(callbacks, 0)
})
test("public template facade composes private source references with the separate read port and captured config", async context => {
  const root = await mkdtemp(join(await realpath(homedir()), ".guildcontrol-public-template-facade-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, "private-source")
  await writeFile(file, CODE + "\n", { mode: 0o600 })
  let publicCalls = 0, managedCalls = 0, globalCalls = 0, failProvider = false
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global fetch") }
  context.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })
  const value = config(true, [file])
  const port = { getTemplate: async (code: string) => { publicCalls++; assert.equal(code, CODE); if (failProvider) throw Error(`${CODE} ${TOKEN} ${file}`); return raw(code) } }
  const service = new ConnectorService({ config: value, publicTemplateClient: port, clientOptions: { fetchImplementation: async () => { managedCalls++; throw Error(TOKEN) } } })
  port.getTemplate = async () => { throw Error("late port mutation") }
  value.publicTemplateCodeFiles = ["/private/replaced"]
  value.allowPublicTemplateAudit = false
  const inventory = await service.listPublicTemplateSources()
  const result = await service.inspectPublicGuildTemplate(inventory.sources[0]!.sourceRef)
  assert.equal(publicCalls, 1); assert.equal(managedCalls, 0)
  for (const forbidden of [CODE, TOKEN, file, "private-source"]) assert.equal(JSON.stringify({ inventory, result }).includes(forbidden), false)
  failProvider = true
  await assert.rejects(service.inspectPublicGuildTemplate(inventory.sources[0]!.sourceRef), error => {
    for (const forbidden of [CODE, TOKEN, file]) assert.equal((String(error) + JSON.stringify(error)).includes(forbidden), false)
    assert.equal(Object.hasOwn(error as object, "cause"), false)
    return true
  })
  assert.equal(publicCalls, 2)
  assert.equal(managedCalls, 0)
  const other = new ConnectorService({ config: config(true, [file]), publicTemplateClient: { getTemplate: async () => { throw Error("private provider cause") } } })
  await assert.rejects(other.inspectPublicGuildTemplate(inventory.sources[0]!.sourceRef), error => { assert.equal(String(error).includes("private"), false); return true })
})
test("public template facade structural comparison requires neither registrations nor provider access", async () => {
  let calls = 0
  const service = new ConnectorService({ config: config(), publicTemplateClient: { getTemplate: async () => { calls++; throw Error(CODE) } }, clientOptions: { fetchImplementation: async () => { calls++; throw Error(TOKEN) } } })
  assert.equal(typeof service.compareGuildTemplateStructures, "function")
  const { projectPublicGuildTemplate, compareGuildTemplateStructures } = await import("../src/public-template-analysis.js")
  const snapshot = projectPublicGuildTemplate(raw(CODE))
  const result = service.compareGuildTemplateStructures({ left: { kind: "analysis", snapshot }, right: { kind: "analysis", snapshot } })
  assert.equal(typeof result, "object")
  assert.deepEqual(result, compareGuildTemplateStructures({ left: { kind: "analysis", snapshot }, right: { kind: "analysis", snapshot } }, { forbiddenTexts: [TOKEN] }))
  assert.equal(calls, 0)
  for (const forbidden of [CODE, TOKEN]) assert.equal(JSON.stringify(result).includes(forbidden), false)
})
test("public template selected facade options and references refuse hostile values before source I/O", async () => {
  let callbacks = 0, calls = 0
  const service = new ConnectorService({ config: config(true, ["/private/nonexistent-source"]), publicTemplateClient: { getTemplate: async () => { calls++; throw Error(CODE) } } })
  const options = Object.defineProperty({}, "signal", { enumerable: true, get() { callbacks++; throw Error(CODE) } })
  for (const operation of [() => service.listPublicTemplateSources(options), () => service.inspectPublicGuildTemplate(REF, options)]) {
    await assert.rejects(operation(), error => { assert.match(String(error), /invalid-input/u); return true })
  }
  await assert.rejects(service.inspectPublicGuildTemplate({ toString() { callbacks++; return REF } } as unknown as string))
  assert.equal(callbacks, 0); assert.equal(calls, 0)
})
