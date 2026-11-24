import assert from "node:assert/strict"
import test from "node:test"
import { createConnectorConfigDocument, parseConnectorConfigDocument } from "../src/config-document.js"
import { loadConnectorConfigDocument } from "../src/config.js"
import { ScopePolicy } from "../src/policy.js"
import { parseConnectorProfile } from "../src/profile.js"
const ENV = { DISCORD_PUBLIC_TEMPLATE_TEST_TOKEN: "synthetic-public-template-token" }
function document(capability = false, files?: readonly string[]) {
  return createConnectorConfigDocument({ name: "public-template-policy", applicationId: "900000000000000001", botId: "900000000000000002", credentialVariable: "DISCORD_PUBLIC_TEMPLATE_TEST_TOKEN", guildIds: ["100000000000000001"], channelIds: [], toolsets: ["guild-templates"], toolSurface: "full", capabilities: { publicTemplateAudit: capability }, storage: files === undefined ? {} : { publicTemplateCodeFiles: files } })
}
function config(capability = false, files?: readonly string[]) { return loadConnectorConfigDocument(document(capability, files), ENV) }
test("public template registration defaults disabled and empty without reading registered files", () => {
  const value = config()
  assert.equal(value.allowPublicTemplateAudit, false)
  assert.deepEqual(value.publicTemplateCodeFiles, [])
  const registered = config(true, ["/does-not-exist/private-template-code"])
  assert.deepEqual(registered.publicTemplateCodeFiles, ["/does-not-exist/private-template-code"])
  const independent = new ScopePolicy({ ...registered, allowedGuildIds: new Set<string>(), allowedChannelIds: new Set<string>() })
  assert.equal(independent.describe().publicTemplateAuditEnabled, true)
  assert.doesNotThrow(() => independent.assertPublicTemplateReadable())
  assert.equal(independent.describe().guildTemplateAuditEnabled, false)
  assert.equal(independent.describe().guildTemplateChangesEnabled, false)
})
test("public template paths are bounded canonical exact registrations with fixed private errors", () => {
  assert.equal(config(true, Array.from({ length: 8 }, (_, index) => `/private/template-${index}`)).publicTemplateCodeFiles?.length, 8)
  for (const files of [["relative-private-code"], ["/private/../private/code"], ["/private/code/"], ["/private/code", "/private/code"], ["/private/private\u0000code"], Array.from({ length: 9 }, (_, index) => `/private/template-${index}`)]) {
    assert.throws(() => config(true, files), error => { assert.equal(String(error).includes(files[0]!), false); return true })
  }
})
test("public template policy copies complete source inventory, requires exact true and exposes no paths", () => {
  const files = ["/private/secret-template-source"], value = config(true, files), policy = new ScopePolicy(value)
  files.push("/private/later")
  assert.doesNotThrow(() => policy.assertPublicTemplateReadable())
  assert.equal(policy.describe().publicTemplateSourceCount, 1)
  assert.equal(JSON.stringify(policy.describe()).includes("secret-template-source"), false)
  for (const candidate of [{ ...value, allowPublicTemplateAudit: "true" }, { ...value, publicTemplateCodeFiles: [] }, { ...value, publicTemplateCodeFiles: ["/private/ok", "relative"] }]) {
    const denied = new ScopePolicy(candidate as typeof value)
    assert.throws(() => denied.assertPublicTemplateReadable())
    assert.equal(denied.describe().publicTemplateAuditEnabled, false)
  }
  let callbacks = 0
  for (const key of ["allowPublicTemplateAudit", "publicTemplateCodeFiles"]) {
    const candidate = { ...value }
    Object.defineProperty(candidate, key, { get() { callbacks++; return true } })
    const denied = new ScopePolicy(candidate)
    assert.throws(() => denied.assertPublicTemplateReadable())
  }
  assert.equal(callbacks, 0)
})
test("public template private custody never enters portable profiles including empty own registrations", () => {
  assert.doesNotThrow(() => parseConnectorProfile(document()))
  assert.throws(() => parseConnectorProfile(document(true)))
  assert.throws(() => parseConnectorProfile(document(false, [])))
  assert.throws(() => parseConnectorProfile(document(false, ["/private/code"])))
  assert.doesNotThrow(() => parseConnectorConfigDocument(document(true, [])))
})
test("public template selections refuse accessor, proxy and sparse registrations without callbacks", () => {
  let callbacks = 0
  const base = document(true)
  const revoked = Proxy.revocable([], {})
  revoked.revoke()
  assert.throws(() => parseConnectorConfigDocument({ ...base, storage: { publicTemplateCodeFiles: revoked.proxy } }), /Public template source registration is invalid/u)
  for (const files of [new Proxy([], { get() { callbacks++; throw Error("private path") } }), Array(1), [Object.defineProperty({}, "toString", { value() { callbacks++; return "/private/code" } })]]) {
    assert.throws(() => parseConnectorConfigDocument({ ...base, storage: { publicTemplateCodeFiles: files } }))
  }
  for (const [container, key] of [["storage", "publicTemplateCodeFiles"], ["capabilities", "publicTemplateAudit"]] as const) {
    const selected = Object.defineProperty({}, key, { enumerable: true, get() { callbacks++; throw Error("private code") } })
    assert.throws(() => parseConnectorConfigDocument({ ...base, [container]: selected }))
    const inherited = Object.create(Object.defineProperty({}, key, { get() { callbacks++; throw Error("private inherited code") } }))
    assert.throws(() => parseConnectorConfigDocument({ ...base, [container]: inherited }))
  }
  const value = config(true, ["/private/code"])
  const hostileCapability = { [Symbol.toPrimitive]() { callbacks++; return true } }
  const capabilityDenied = new ScopePolicy({ ...value, allowPublicTemplateAudit: hostileCapability } as unknown as typeof value)
  assert.throws(() => capabilityDenied.assertPublicTemplateReadable())
  const files = Object.defineProperty(["/private/code"], "0", { get() { callbacks++; throw Error("private code") } })
  const denied = new ScopePolicy({ ...value, publicTemplateCodeFiles: files })
  assert.equal(denied.describe().publicTemplateSourceCount, 0)
  assert.throws(() => denied.assertPublicTemplateReadable())
  assert.equal(callbacks, 0)
})
test("public template root authority containers cannot be inherited plain values", () => {
  for (const container of ["capabilities", "storage"] as const) {
    const base = document(true, ["/private/code"])
    const candidate = { ...base }
    delete (candidate as unknown as Record<string, unknown>)[container]
    Object.setPrototypeOf(candidate, { [container]: base[container] })
    assert.throws(() => parseConnectorConfigDocument(candidate), /Public template configuration is invalid/u)
  }
})
test("public template root inherited container getters are refused without evaluation", () => {
  let callbacks = 0
  for (const container of ["capabilities", "storage"] as const) {
    const base = document(true, ["/private/code"])
    const candidate = { ...base }
    delete (candidate as unknown as Record<string, unknown>)[container]
    Object.setPrototypeOf(candidate, Object.defineProperty({}, container, { get() { callbacks++; return base[container] } }))
    let rejected = false
    try { parseConnectorConfigDocument(candidate) } catch { rejected = true }
    assert.equal(callbacks, 0)
    assert.equal(rejected, true)
  }
})
test("public template root proxy ancestry is refused before property traps", () => {
  let callbacks = 0
  for (const container of ["capabilities", "storage"] as const) {
    const base = document(true, ["/private/code"])
    const candidate = { ...base }
    delete (candidate as unknown as Record<string, unknown>)[container]
    Object.setPrototypeOf(candidate, new Proxy({ [container]: base[container] }, {
      get(target, key, receiver) { callbacks++; return Reflect.get(target, key, receiver) },
      getOwnPropertyDescriptor(target, key) { callbacks++; return Reflect.getOwnPropertyDescriptor(target, key) },
      ownKeys(target) { callbacks++; return Reflect.ownKeys(target) },
      getPrototypeOf(target) { callbacks++; return Reflect.getPrototypeOf(target) },
    }))
    let rejected = false
    try { parseConnectorConfigDocument(candidate) } catch { rejected = true }
    assert.equal(callbacks, 0)
    assert.equal(rejected, true)
  }
})
test("public template own authority containers retain valid explicit registration semantics", () => {
  const base = document(true, ["/private/second", "/private/first"])
  const parsed = parseConnectorConfigDocument(base)
  assert.equal(parsed.capabilities.publicTemplateAudit, true)
  assert.deepEqual(parsed.storage.publicTemplateCodeFiles, ["/private/second", "/private/first"])
  assert.doesNotThrow(() => parseConnectorConfigDocument(Object.assign(Object.create(null), base)))
})
