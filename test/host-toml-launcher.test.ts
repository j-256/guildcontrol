import assert from "node:assert/strict"
import test from "node:test"

async function domain() { const d = await import("../src/host-toml-launcher.js").catch(() => null); assert.ok(d, "Reviewed TOML launcher byte editor must exist"); return d }
const POLICY = "/private/launcher-policy.json", SECRET = "PRIVATE_UNRELATED_TOML_CANARY"
const SELECTION = { serverName: "guildcontrol", policy: { kind: "config" as const, path: POLICY }, targetVersion: "2.4.0", timeoutMode: "preserve" as const }
function launcher(options: { version?: string; newline?: string; timeout?: string; prefix?: string; suffix?: string; quote?: string; policy?: string } = {}): string {
  const quote = options.quote ?? '"', newline = options.newline ?? "\n"
  return `${options.prefix ?? ""}[mcp_servers.guildcontrol]${newline}command = ${quote}npx${quote}${newline}args = [${quote}--yes${quote}, ${quote}guildctl@${options.version ?? "2.3.9"}${quote}, ${quote}serve${quote}, ${quote}--config${quote}, ${quote}${options.policy ?? POLICY}${quote}]${newline}${options.timeout === undefined ? "" : `tool_timeout_sec = ${options.timeout}${newline}`}${options.suffix ?? ""}`
}
function bytes(value: string): Uint8Array { return new TextEncoder().encode(value) }
function safe(error: unknown): boolean { assert.ok(error instanceof Error); assert.equal(Object.hasOwn(error, "cause"), false); assert.doesNotMatch(String(error) + JSON.stringify(error), /PRIVATE_UNRELATED|launcher-policy|mcp_servers|ParseError|SyntaxError|line [0-9]/u); return true }

test("reviewed older exact pin changes only its AST-proven string token and reports no private source", async () => {
  const d = await domain(), source = launcher({ prefix: `secret = "${SECRET}"\n`, suffix: "required = true\ndefault_tools_approval_mode = 'writes'\n" }), result = d.reviewCodexLauncherText(bytes(source), SELECTION)
  assert.equal(result.review.oldVersion, "2.3.9"); assert.equal(result.review.targetVersion, "2.4.0"); assert.equal(result.review.pin, "update"); assert.equal(result.review.timeout, "leave-absent"); assert.equal(result.review.writeRequired, true)
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"'))
  assert.doesNotMatch(JSON.stringify(result.review), /PRIVATE_UNRELATED|launcher-policy|mcp_servers|range|offset|source|span/u)
  assert.equal(Object.isFrozen(result.review), true); assert.equal(Object.isFrozen(result.review.limitations), true)
  d.clearCodexLauncherEdit(result.handle)
})

test("same exact version preserves original bytes without automatic downgrade", async () => {
  const d = await domain()
  for (const [oldVersion, targetVersion] of [["2.4.0", "2.4.0"], ["2.4.0+same", "2.4.0+same"]] as const) {
    const source = launcher({ version: oldVersion, timeout: "17", quote: "'" }), result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, targetVersion: targetVersion! })
    assert.equal(result.review.writeRequired, false); assert.equal(result.review.pin, "preserve"); assert.equal(result.review.timeout, "preserve-existing")
    assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source)
    d.clearCodexLauncherEdit(result.handle)
  }
  for (const [oldVersion, targetVersion] of [["2.4.1", "2.4.0"], ["2.4.0", "2.4.0-rc.1"], ["2.4.0-rc.10", "2.4.0-rc.2"], ["2.4.0-z", "2.4.0-9"]] as const) assert.throws(() => d.reviewCodexLauncherText(bytes(launcher({ version: oldVersion })), { ...SELECTION, targetVersion }), safe)
})

test("bounded exact SemVer uses decimal and ASCII precedence rather than JavaScript number coercion", async () => {
  const d = await domain()
  for (const [oldVersion, targetVersion] of [["9007199254740992.0.0", "9007199254740993.0.0"], ["2.4.0-1", "2.4.0-alpha"], ["2.4.0-rc.9", "2.4.0-rc.10"], ["2.4.0-rc.1", "2.4.0"]] as const) {
    const result = d.reviewCodexLauncherText(bytes(launcher({ version: oldVersion })), { ...SELECTION, targetVersion: targetVersion! }); assert.equal(result.review.pin, "update"); d.clearCodexLauncherEdit(result.handle)
  }
  for (const version of ["latest", "v2.4.0", "2.04.0", "2.4", "2.4.0-01", "2.4.0-", "2.4.0+", "2.4.0-\u00e9", "2.4.0+" + "a".repeat(256)]) for (const side of ["old", "target"]) assert.throws(() => d.reviewCodexLauncherText(bytes(launcher({ version: side === "old" ? version : "2.3.9" })), { ...SELECTION, targetVersion: side === "target" ? version : "2.4.0" }), safe)
})

test("timeout preservation accepts any existing TOML value and insertion is explicit and table-owned", async () => {
  const d = await domain()
  for (const timeout of ["17", "'custom'", "false", "nan", "{ custom = 1 }"]) {
    const source = launcher({ timeout }), result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, timeoutMode: "insert-if-missing" })
    assert.equal(result.review.timeout, "preserve-existing"); assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')); d.clearCodexLauncherEdit(result.handle)
  }
  const source = launcher({ suffix: `[mcp_servers.guildcontrol.env]\nPRIVATE = "${SECRET}"\n[mcp_servers.other]\ncommand = 'different'\n` }), result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, timeoutMode: "insert-if-missing" })
  assert.equal(result.review.timeout, "insert")
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"').replace("[mcp_servers.guildcontrol.env]", "tool_timeout_sec = 180\n[mcp_servers.guildcontrol.env]"))
  d.clearCodexLauncherEdit(result.handle)
})

test("timeout-only edit preserves equal-version pin and EOF comment with only necessary delimiters", async () => {
  const d = await domain(), source = launcher({ version: "2.4.0" }).trimEnd() + " # trailing comment", result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, timeoutMode: "insert-if-missing" })
  assert.equal(result.review.pin, "preserve"); assert.equal(result.review.writeRequired, true); assert.equal(result.review.timeout, "insert")
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source + "\ntool_timeout_sec = 180")
  d.clearCodexLauncherEdit(result.handle)
})

test("astral UTF16 prefixes CRLF quoted keys and literal old tokens preserve nonselected bytes", async () => {
  const d = await domain(), source = launcher({ prefix: "title = 'Astral \ud83d\udca0 and \u00e9'\r\n", newline: "\r\n", quote: "'", suffix: "[unrelated]\r\nvalue = 0x10\r\n" }).replace("[mcp_servers.guildcontrol]", '["mcp_servers"."guildcontrol"]'), result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, timeoutMode: "insert-if-missing" })
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace("'guildctl@2.3.9'", '"guildctl@2.4.0"').replace("[unrelated]", "tool_timeout_sec = 180\r\n[unrelated]"))
  d.clearCodexLauncherEdit(result.handle)
})

test("full unrelated TOML forms and fake selected headers inside multiline strings remain byte-identical", async () => {
  const d = await domain(), prefix = `text = """\n[mcp_servers.guildcontrol]\ncommand = \\"wrong\\"\nargs = []\n"""\nliteral = '''\n[mcp_servers.guildcontrol]\ncommand = 'wrong'\n'''\nnumber = inf\ndate = 2026-11-23T01:02:03Z\narr = [1, 'two', { nested = true }]\n[[products]]\nname = 'unrelated'\n`, source = launcher({ prefix }), result = d.reviewCodexLauncherText(bytes(source), SELECTION)
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')); d.clearCodexLauncherEdit(result.handle)
})

test("whole-document duplicate aliases invalid dates escapes and hidden target impostors refuse privately", async () => {
  const d = await domain()
  const invalid = [launcher() + '["mcp_servers"."guildcontrol"]\n', launcher() + 'args = []\n', launcher({ prefix: "x = 1\n\"x\" = 2\n" }), launcher({ prefix: "bad = 2026-02-30\n" }), launcher({ prefix: 'bad = "\\q"\n' }), `text = '''${launcher()}'''\n`, launcher().replace("[mcp_servers.guildcontrol]", "[[mcp_servers.guildcontrol]]"), launcher().replace("[mcp_servers.guildcontrol]", "[mcp_servers.other]")]
  for (const source of invalid) assert.throws(() => d.reviewCodexLauncherText(bytes(source), SELECTION), safe)
})

test("selected generated-compatible shape rejects reordered extra custom remote and multiline launchers", async () => {
  const d = await domain(), source = launcher()
  for (const changed of [source.replace('"npx"', '"node"'), source.replace('"--yes", ', ''), source.replace('"--yes", "guildctl@2.3.9"', '"guildctl@2.3.9", "--yes"'), source.replace('"serve", ', '"serve", "extra", '), source.replace('guildctl@2.3.9', 'other@2.3.9'), source.replace('"--config"', '"--profile"'), source.replace(POLICY, '/private/other.json'), source.replace('"npx"', '"""npx"""'), source.replace('args = [', 'args = [\n'), source + 'url = "https://remote.invalid/PRIVATE_UNRELATED"\n', source.replace('command =', 'nested.command ='), 'mcp_servers.guildcontrol = { command = "npx", args = [] }\n']) assert.throws(() => d.reviewCodexLauncherText(bytes(changed), SELECTION), safe)
})

test("profile policy selection matches exact normalized profile name without config fallback", async () => {
  const d = await domain(), source = launcher().replace('"--config", "' + POLICY + '"', '"--profile", "support-bot"'), selection = { ...SELECTION, policy: { kind: "profile" as const, name: "support-bot" } }, result = d.reviewCodexLauncherText(bytes(source), selection)
  assert.equal(result.review.pin, "update"); d.clearCodexLauncherEdit(result.handle)
  for (const policy of [{ kind: "profile", name: "other" }, { kind: "profile", name: " support-bot" }, { kind: "profile", name: "../support-bot" }, { kind: "profile", name: "support-bot", path: POLICY }, { kind: "config", path: "relative" }, { kind: "config", path: "/private/../private/launcher-policy.json" }]) assert.throws(() => d.reviewCodexLauncherText(bytes(source), { ...selection, policy } as never), safe)
})

test("input UTF8 NUL BOM and resource failures are bounded content-free and do not poison subsequent review", async () => {
  const d = await domain()
  const bad = [new Uint8Array([0xff]), new Uint8Array([0xc0, 0xaf]), new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(launcher())]), bytes(launcher() + "\0"), bytes("x".repeat(1048577)), bytes(launcher({ prefix: 'deep = ' + '['.repeat(100) + '0' + ']'.repeat(100) + '\n' })), bytes(launcher({ prefix: Array.from({ length: 30000 }, (_, i) => `key${i} = ${i}\n`).join("") }))]
  for (const value of bad) assert.throws(() => d.reviewCodexLauncherText(value, SELECTION), safe)
  const good = d.reviewCodexLauncherText(bytes(launcher()), SELECTION); assert.equal(good.review.pin, "update"); d.clearCodexLauncherEdit(good.handle)
})

test("selection and byte capture reject getters proxies inherited fields and shared resizable buffers with zero callbacks", async () => {
  const d = await domain(); let callbacks = 0
  const proxy = new Proxy({}, { get() { callbacks++; return undefined }, has() { callbacks++; return false }, ownKeys() { callbacks++; return [] } })
  const selectionGetter = Object.defineProperty({ ...SELECTION }, "targetVersion", { enumerable: true, get() { callbacks++; return "2.4.0" } })
  for (const selection of [selectionGetter, proxy, Object.assign(Object.create(proxy), SELECTION), Object.create(SELECTION), { ...SELECTION, timeoutMode: undefined }, { ...SELECTION, targetVersion: undefined }, { ...SELECTION, extra: SECRET }, { ...SELECTION, policy: Object.defineProperty({ kind: "config" }, "path", { enumerable: true, get() { callbacks++; return POLICY } }) }]) assert.throws(() => d.reviewCodexLauncherText(bytes(launcher()), selection as never), safe)
  assert.throws(() => d.reviewCodexLauncherText(new Proxy(bytes(launcher()), { get() { callbacks++; return undefined } }), SELECTION), safe)
  assert.throws(() => d.reviewCodexLauncherText(new Uint8Array(new SharedArrayBuffer(1024)), SELECTION), safe)
  const resizable = Reflect.construct(ArrayBuffer, [1024, { maxByteLength: 2048 }]) as ArrayBuffer
  assert.throws(() => d.reviewCodexLauncherText(new Uint8Array(resizable), SELECTION), safe)
  const value = bytes(launcher()); Object.defineProperty(value, "byteLength", { get() { callbacks++; return 0 } }); Object.defineProperty(value, "buffer", { get() { callbacks++; return new ArrayBuffer(0) } })
  const good = d.reviewCodexLauncherText(value, SELECTION); d.clearCodexLauncherEdit(good.handle); assert.equal(callbacks, 0)
})

test("opaque edit state owns copies materializes independent bytes and clears without exposing source", async () => {
  const d = await domain(), source = bytes(launcher({ prefix: `secret = '${SECRET}'\n` })), result = d.reviewCodexLauncherText(source, SELECTION), expected = launcher({ prefix: `secret = '${SECRET}'\n` }).replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')
  source.fill(0)
  const first = d.materializeCodexLauncherEdit(result.handle), second = d.materializeCodexLauncherEdit(result.handle)
  first.fill(0); assert.equal(Buffer.from(second).toString("utf8"), expected)
  let serialized: string | undefined; try { serialized = JSON.stringify(result.handle) } catch (error) { safe(error) }; assert.equal(serialized, undefined)
  assert.throws(() => structuredClone(result.handle)); assert.deepEqual(Object.keys(result.handle), [])
  d.clearCodexLauncherEdit(result.handle); d.clearCodexLauncherEdit(result.handle); assert.throws(() => d.materializeCodexLauncherEdit(result.handle), safe)
  for (const forged of [{}, new Proxy({}, { get() { throw new Error(SECRET) } })]) assert.throws(() => d.materializeCodexLauncherEdit(forged as never), safe)
  assert.equal(Buffer.from(second).toString("utf8"), expected)
})

test("existing timeout subtrees stay exact while selected remote aliases cannot be hidden in child tables", async () => {
  const d = await domain()
  for (const suffix of ["tool_timeout_sec.custom = 9\n", "[mcp_servers.guildcontrol.tool_timeout_sec]\ncustom = 9\n"]) {
    const source = launcher({ suffix }), result = d.reviewCodexLauncherText(bytes(source), { ...SELECTION, timeoutMode: "insert-if-missing" })
    assert.equal(result.review.timeout, "preserve-existing"); assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')); d.clearCodexLauncherEdit(result.handle)
  }
  for (const key of ["url", "http_headers", "env_http_headers", "bearer_token_env_var", "type", "transport"]) for (const suffix of [`${key} = 'remote'\n`, `[mcp_servers.guildcontrol.${key}]\nvalue = 'remote'\n`]) assert.throws(() => d.reviewCodexLauncherText(bytes(launcher({ suffix })), SELECTION), safe)
  const source = launcher({ suffix: "[mcp_servers.guildcontrol.env]\nurl = 'preserved environment name'\n" }), result = d.reviewCodexLauncherText(bytes(source), SELECTION)
  assert.equal(Buffer.from(d.materializeCodexLauncherEdit(result.handle)).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')); d.clearCodexLauncherEdit(result.handle)
})

test("maximum byte input with low syntax count is accepted and materialization has no filesystem or fetch effects", async () => {
  const d = await domain(), base = launcher(), prefix = "#" + "a".repeat(1048576 - Buffer.byteLength(base) - 2) + "\n", source = prefix + base, previous = globalThis.fetch; let calls = 0
  globalThis.fetch = async () => { calls++; throw new Error(SECRET) }
  try {
    const result = d.reviewCodexLauncherText(bytes(source), SELECTION), output = d.materializeCodexLauncherEdit(result.handle)
    assert.equal(output.byteLength, 1048576); assert.equal(Buffer.from(output).toString("utf8"), source.replace('"guildctl@2.3.9"', '"guildctl@2.4.0"')); d.clearCodexLauncherEdit(result.handle)
    assert.equal(calls, 0)
  } finally { globalThis.fetch = previous }
})

test("equal-precedence different exact builds refuse instead of promising an unverifiable preserved target", async () => {
  const d = await domain()
  for (const [oldVersion, targetVersion] of [["2.0.0+one", "2.0.0+two"], ["2.3.9+foo", "2.3.9"], ["2.3.9", "2.3.9+foo"], ["2.3.9-rc.1+one", "2.3.9-rc.1+two"]] as const) for (const timeoutMode of ["preserve", "insert-if-missing"] as const) assert.throws(() => d.reviewCodexLauncherText(bytes(launcher({ version: oldVersion })), { ...SELECTION, targetVersion, timeoutMode }), safe)
})
