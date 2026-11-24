import { isAbsolute, resolve } from "node:path"
import { types as utilTypes } from "node:util"
import { createContext, Script } from "node:vm"
import { parseTOML, type AST } from "toml-eslint-parser"
import { compareHostLauncherVersions, normalizeHostLauncherVersion } from "./host-launcher-version.js"

export const HOST_TOML_LAUNCHER_LIMITS = Object.freeze({ bytes: 1_048_576, syntaxItems: 100_000, depth: 64, timeoutMs: 5_000, serverNameCharacters: 256, pathCharacters: 4_096, profileNameCharacters: 64 })
export interface CodexLauncherSelection { readonly serverName: string; readonly policy: { readonly kind: "config"; readonly path: string } | { readonly kind: "profile"; readonly name: string }; readonly targetVersion: string; readonly timeoutMode: "preserve" | "insert-if-missing" }
export interface CodexLauncherReview { readonly oldVersion: string; readonly targetVersion: string; readonly pin: "update" | "preserve"; readonly timeout: "insert" | "preserve-existing" | "leave-absent"; readonly writeRequired: boolean; readonly limitations: readonly string[] }
declare const EDIT: unique symbol
export interface CodexLauncherEdit { readonly [EDIT]: true }
export interface ReviewedCodexLauncherText { readonly review: Readonly<CodexLauncherReview>; readonly handle: CodexLauncherEdit }
export class CodexLauncherTextError extends Error { constructor() { super("Codex launcher text cannot be safely reviewed or edited"); this.name = "CodexLauncherTextError" } }
function fail(): never { throw new CodexLauncherTextError() }
const LIMITATIONS = Object.freeze([
  "The match establishes generated-compatible launcher shape, not historical provenance or the safety of preserved host settings",
  "Installed or registry target selection does not prove release availability, future package bytes, cache state or successful startup",
  "A missing timeout is unhandled when timeout preservation is selected; existing timeout values are preserved without interpretation",
  "Only standard selected tables with direct single-line command and args are supported; broader selected layouts remain unverified",
  "Synchronous VM interruption is not a sandbox, heap isolation, an asynchronous deadline or secure erasure",
])
const TYPED_ARRAY_PROTO = Object.getPrototypeOf(Uint8Array.prototype)
const BYTE_LENGTH = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTO, "byteLength")!.get!
const ARRAY_BUFFER = Object.getOwnPropertyDescriptor(TYPED_ARRAY_PROTO, "buffer")!.get!
const RESIZABLE = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "resizable")!.get!
const SET = Uint8Array.prototype.set, FILL = Uint8Array.prototype.fill
const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
const DECODE = TextDecoder.prototype.decode
const VM_SCRIPT = new Script("trustedReview(source, selection)", { filename: "guildcontrol-codex-launcher-review.vm" })
const REMOTE_FIELDS = new Set(["url", "http_headers", "env_http_headers", "bearer_token_env_var"])
const PROFILE_NAME = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/u
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/u
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || utilTypes.isProxy(value) || Array.isArray(value)) fail()
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) fail()
  const names = Reflect.ownKeys(value)
  if (names.length !== keys.length || names.some(key => typeof key !== "string" || !keys.includes(key))) fail()
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail(); result[key] = descriptor.value }
  return result
}
function captureSelection(value: unknown): Readonly<CodexLauncherSelection> {
  const raw = record(value, ["serverName", "policy", "targetVersion", "timeoutMode"])
  if (typeof raw.serverName !== "string" || raw.serverName.length > HOST_TOML_LAUNCHER_LIMITS.serverNameCharacters || !/^[A-Za-z0-9_-]+$/u.test(raw.serverName) || raw.timeoutMode !== "preserve" && raw.timeoutMode !== "insert-if-missing") fail()
  if (!raw.policy || typeof raw.policy !== "object" || utilTypes.isProxy(raw.policy)) fail()
  const kindDescriptor = Object.getOwnPropertyDescriptor(raw.policy, "kind")
  if (!kindDescriptor || !Object.hasOwn(kindDescriptor, "value")) fail()
  let policy: CodexLauncherSelection["policy"]
  if (kindDescriptor.value === "config") {
    const selected = record(raw.policy, ["kind", "path"]), path = selected.path
    if (typeof path !== "string" || path.length > HOST_TOML_LAUNCHER_LIMITS.pathCharacters || path.includes("\0") || !isAbsolute(path) || resolve(path) !== path) fail()
    encodeURIComponent(path); policy = Object.freeze({ kind: "config", path })
  } else if (kindDescriptor.value === "profile") {
    const selected = record(raw.policy, ["kind", "name"]), name = selected.name
    if (typeof name !== "string" || name.length > HOST_TOML_LAUNCHER_LIMITS.profileNameCharacters || !PROFILE_NAME.test(name) || WINDOWS_DEVICE.test(name)) fail()
    policy = Object.freeze({ kind: "profile", name })
  } else fail()
  return Object.freeze({ serverName: raw.serverName, policy, targetVersion: normalizeHostLauncherVersion(raw.targetVersion), timeoutMode: raw.timeoutMode })
}
function copyBytes(value: unknown): Buffer {
  if (!value || utilTypes.isProxy(value) || !utilTypes.isUint8Array(value)) fail()
  const length = BYTE_LENGTH.call(value) as number, buffer = ARRAY_BUFFER.call(value) as ArrayBuffer
  if (length < 1 || length > HOST_TOML_LAUNCHER_LIMITS.bytes || utilTypes.isSharedArrayBuffer(buffer) || RESIZABLE.call(buffer)) fail()
  const result = Buffer.alloc(length); SET.call(result, value); return result
}
function decode(bytes: Buffer): string {
  if (bytes.includes(0) || bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) fail()
  return DECODE.call(DECODER, bytes)
}
function range(node: { range: number[] }, length: number): readonly [number, number] {
  const [start, end] = node.range
  if (typeof start !== "number" || typeof end !== "number" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || end > length) fail()
  return [start, end]
}
function children(node: AST.TOMLNode): AST.TOMLNode[] {
  switch (node.type) {
    case "Program": case "TOMLTopLevelTable": return node.body
    case "TOMLTable": return [node.key, ...node.body]
    case "TOMLKeyValue": return [node.key, node.value]
    case "TOMLKey": return node.keys
    case "TOMLArray": return node.elements
    case "TOMLInlineTable": return node.body
    case "TOMLBare": case "TOMLQuoted": case "TOMLValue": return []
    default: fail()
  }
}
function admitAst(ast: AST.TOMLProgram, source: string): void {
  let items = ast.tokens.length + ast.comments.length
  if (items > HOST_TOML_LAUNCHER_LIMITS.syntaxItems) fail()
  for (const token of [...ast.tokens, ...ast.comments]) range(token, source.length)
  const seen = new Set<object>(), stack: { node: AST.TOMLNode; parent: AST.TOMLNode | null; depth: number }[] = [{ node: ast, parent: null, depth: 0 }]
  while (stack.length) {
    const current = stack.pop()!
    if (++items > HOST_TOML_LAUNCHER_LIMITS.syntaxItems || current.depth > HOST_TOML_LAUNCHER_LIMITS.depth || seen.has(current.node) || current.node.parent !== current.parent) fail()
    seen.add(current.node); range(current.node, source.length)
    for (const child of children(current.node)) stack.push({ node: child, parent: current.node, depth: current.depth + 1 })
  }
}
function keys(node: AST.TOMLKey): string[] { return node.keys.map(key => key.type === "TOMLBare" ? key.name : key.value) }
function samePath(left: readonly (string | number)[], right: readonly string[]): boolean { return left.length === right.length && left.every((value, index) => value === right[index]) }
function string(node: AST.TOMLContentNode): AST.TOMLStringValue {
  if (node.type !== "TOMLValue" || node.kind !== "string" || node.multiline) fail()
  return node
}
interface Layout { readonly version: string; readonly token: readonly [number, number]; readonly insertion: number; readonly newline: string; readonly timeoutExists: boolean }
function parseReview(source: string, selection: CodexLauncherSelection): Layout {
  const ast = parseTOML(source, { tomlVersion: "1.0.0" }); admitAst(ast, source)
  const body = ast.body[0].body, path = ["mcp_servers", selection.serverName]
  const selected = body.filter((node): node is AST.TOMLTable => node.type === "TOMLTable" && samePath(node.resolvedKey, path))
  if (selected.length !== 1) fail()
  const table = selected[0]!
  if (table.kind !== "standard") fail()
  const command = table.body.filter(node => samePath(keys(node.key), ["command"])), args = table.body.filter(node => samePath(keys(node.key), ["args"]))
  if (command.length !== 1 || args.length !== 1 || string(command[0]!.value).value !== "npx") fail()
  if ([command[0]!, args[0]!].some(node => /[\r\n]/u.test(source.slice(...range(node, source.length))))) fail()
  const values = args[0]!.value
  if (values.type !== "TOMLArray" || values.elements.length !== 5) fail()
  const arguments_ = values.elements.map(string), policy = selection.policy
  if (arguments_[0]!.value !== "--yes" || arguments_[2]!.value !== "serve" || arguments_[3]!.value !== (policy.kind === "config" ? "--config" : "--profile") || arguments_[4]!.value !== (policy.kind === "config" ? policy.path : policy.name)) fail()
  const packageToken = arguments_[1]!, packageValue = packageToken.value
  if (!packageValue.startsWith("guildctl@")) fail()
  const version = normalizeHostLauncherVersion(packageValue.slice("guildctl@".length)), token = range(packageToken, source.length)
  if (!ast.tokens.some(item => item.range[0] === token[0] && item.range[1] === token[1] && (item.type === "BasicString" || item.type === "LiteralString"))) fail()
  let timeoutExists = false
  for (const entry of table.body) {
    const key = keys(entry.key), first = key[0]!
    if (REMOTE_FIELDS.has(first)) fail()
    if (first === "type" || first === "transport") { if (key.length !== 1 || string(entry.value).value !== "stdio") fail() }
    if (first === "tool_timeout_sec") timeoutExists = true
  }
  for (const entry of body) if (entry.type === "TOMLTable" && entry.resolvedKey.length > path.length && path.every((part, index) => entry.resolvedKey[index] === part)) {
    if (REMOTE_FIELDS.has(String(entry.resolvedKey[path.length])) || entry.resolvedKey[path.length] === "type" || entry.resolvedKey[path.length] === "transport") fail()
    if (entry.resolvedKey[path.length] === "tool_timeout_sec") timeoutExists = true
  }
  const next = body.slice(body.indexOf(table) + 1).find(node => node.type === "TOMLTable")
  const insertion = next ? range(next, source.length)[0] : source.length
  const headerEnd = source.indexOf("\n", table.range[0]), observed = /\r\n|\n/u.exec(source)?.[0]
  const newline = headerEnd >= 0 ? source[headerEnd - 1] === "\r" ? "\r\n" : "\n" : observed ?? "\n"
  return { version, token, insertion, newline, timeoutExists }
}
function boundedReview(source: string, selection: CodexLauncherSelection): Layout {
  const input = Object.create(null) as Record<string, unknown>
  Object.defineProperties(input, { source: { value: source }, selection: { value: selection }, trustedReview: { value: parseReview } })
  const context = createContext(input, { codeGeneration: { strings: false, wasm: false } })
  return VM_SCRIPT.runInContext(context, { timeout: HOST_TOML_LAUNCHER_LIMITS.timeoutMs, displayErrors: false }) as Layout
}
function utf8Offset(source: string, index: number): number {
  if (!Number.isSafeInteger(index) || index < 0 || index > source.length) fail()
  if (index > 0 && index < source.length && /[\uD800-\uDBFF]/u.test(source[index - 1]!) && /[\uDC00-\uDFFF]/u.test(source[index]!)) fail()
  return Buffer.byteLength(source.slice(0, index), "utf8")
}
interface Splice { readonly start: number; readonly end: number; readonly replacement: Buffer }
interface EditState { readonly original: Buffer; readonly desired: Buffer }
const EDITS = new WeakMap<object, EditState>(), HANDLES = new WeakSet<object>()
function newHandle(): CodexLauncherEdit { return Object.freeze(() => { fail() }) as unknown as CodexLauncherEdit }
function handleKey(value: unknown): object { if (!value || typeof value !== "object" && typeof value !== "function" || !HANDLES.has(value as object)) fail(); return value as object }
export function reviewCodexLauncherText(value: Uint8Array, rawSelection: CodexLauncherSelection): ReviewedCodexLauncherText {
  let original: Buffer | undefined, desired: Buffer | undefined
  try {
    const selection = captureSelection(rawSelection); original = copyBytes(value)
    const source = decode(original), layout = boundedReview(source, selection), order = compareHostLauncherVersions(layout.version, selection.targetVersion)
    if (order > 0 || order === 0 && layout.version !== selection.targetVersion) fail()
    const pin = order < 0 ? "update" : "preserve", timeout = layout.timeoutExists ? "preserve-existing" : selection.timeoutMode === "insert-if-missing" ? "insert" : "leave-absent"
    const splices: Splice[] = []
    if (pin === "update") splices.push({ start: utf8Offset(source, layout.token[0]), end: utf8Offset(source, layout.token[1]), replacement: Buffer.from(`"guildctl@${selection.targetVersion}"`, "ascii") })
    if (timeout === "insert") {
      const index = utf8Offset(source, layout.insertion), prefix = layout.insertion > 0 && source[layout.insertion - 1] !== "\n" ? layout.newline : "", suffix = layout.insertion < source.length ? layout.newline : ""
      splices.push({ start: index, end: index, replacement: Buffer.from(`${prefix}tool_timeout_sec = 180${suffix}`, "utf8") })
    }
    splices.sort((a, b) => a.start - b.start)
    const parts: Buffer[] = []; let end = 0
    for (const splice of splices) { if (splice.start < end || splice.end < splice.start || splice.end > original.length) fail(); parts.push(original.subarray(end, splice.start), splice.replacement); end = splice.end }
    parts.push(original.subarray(end)); desired = Buffer.concat(parts)
    if (desired.length > HOST_TOML_LAUNCHER_LIMITS.bytes) fail()
    const checked = boundedReview(decode(desired), selection)
    if (checked.version !== (pin === "update" ? selection.targetVersion : layout.version) || checked.timeoutExists !== (layout.timeoutExists || timeout === "insert")) fail()
    let outputOffset = 0; end = 0
    for (const splice of splices) { const count = splice.start - end; if (!desired.subarray(outputOffset, outputOffset + count).equals(original.subarray(end, splice.start))) fail(); outputOffset += count + splice.replacement.length; end = splice.end }
    if (!desired.subarray(outputOffset).equals(original.subarray(end))) fail()
    const handle = newHandle()
    HANDLES.add(handle); EDITS.set(handle, { original, desired })
    const review: CodexLauncherReview = Object.freeze({ oldVersion: layout.version, targetVersion: selection.targetVersion, pin, timeout, writeRequired: splices.length > 0, limitations: LIMITATIONS })
    return Object.freeze({ review, handle })
  } catch { if (original) FILL.call(original, 0); if (desired) FILL.call(desired, 0); fail() }
}
export function materializeCodexLauncherEdit(handle: CodexLauncherEdit): Uint8Array {
  try { const state = EDITS.get(handleKey(handle)); if (!state) fail(); return copyBytes(state.desired) } catch { fail() }
}
export function clearCodexLauncherEdit(handle: CodexLauncherEdit): void {
  try { const key = handleKey(handle), state = EDITS.get(key); if (!state) return; FILL.call(state.original, 0); FILL.call(state.desired, 0); EDITS.delete(key) } catch { fail() }
}
