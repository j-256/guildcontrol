import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { basename, extname, parse, resolve, sep } from "node:path"

import { ConfigurationError } from "./errors.js"
import {
  createMigrationPlan,
  type MigrationOutcomeMapping,
  type MigrationPlanReport,
} from "./migration-planner.js"

export const SOURCE_USAGE_LIMITS = Object.freeze({
  files: 32,
  fileBytes: 256 * 1024,
  totalBytes: 2 * 1024 * 1024,
  references: 4096,
  outputBytes: 512 * 1024,
})

const TEXT_EXTENSIONS = new Set([
  ".c", ".cc", ".cpp", ".cs", ".go", ".h", ".html", ".java", ".js", ".json", ".jsx",
  ".md", ".mjs", ".cjs", ".py", ".rb", ".rs", ".sh", ".toml", ".ts", ".tsx", ".txt", ".yaml", ".yml",
])
const SENSITIVE_COMPONENT = /^(?:\.env(?:\..*)?|\.ssh|\.aws|\.azure|\.gnupg|\.npmrc|\.netrc|sec|secrets?|credentials?|tokens?|id_rsa|id_ed25519)(?:$|\.)/i
const CREDENTIAL_CONTENT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:authorization\s*[:=]\s*["']?\s*(?:bearer|bot)\s+\S|(?:[a-z_]*token|[a-z_]*secret|password|api[_-]?key)\s*["']?\s*[:=]\s*["'][^"'\r\n]+["'])/i
const IDENTIFIER_CHARACTER = /[\p{ID_Continue}$\u200C\u200D]/u

export interface SourceUsageReference {
  readonly sourceTool: string
  readonly occurrences: number
  readonly files: readonly { readonly ordinal: number; readonly occurrences: number }[]
  readonly mapping: MigrationOutcomeMapping
}

export interface SourceUsageMigrationReport {
  readonly format: "guildcontrol.source-usage-migration.v1"
  readonly status: "references-inspected"
  readonly source: MigrationPlanReport["source"]
  readonly target: MigrationPlanReport["target"]
  readonly migrationPlanDigest: string
  readonly filesInspected: number
  readonly bytesInspected: number
  readonly references: readonly SourceUsageReference[]
  readonly runtimeUsageVerified: false
  readonly completeMigrationCoverage: false
  readonly sourceRetained: false
  readonly sourceExecuted: false
  readonly limitations: readonly string[]
}

function inputError(reason: string): ConfigurationError {
  return new ConfigurationError(`Source usage input ${reason}; no partial report was returned`)
}

async function assertPath(file: string): Promise<void> {
  let current = parse(file).root
  for (const component of file.slice(current.length).split(sep)) {
    if (SENSITIVE_COMPONENT.test(component)) throw inputError("is a prohibited credential or private path")
    current = resolve(current, component)
    const stat = await lstat(current)
    if (stat.isSymbolicLink()) throw inputError("must not contain a symbolic link")
    if (current !== file && !stat.isDirectory()) throw inputError("has an unsafe ancestor")
  }
}

async function readSelectedFile(value: string, remainingBytes: number): Promise<{ text: string; bytes: number; identity: string }> {
  if (!value || value.includes("\0")) throw inputError("requires an explicit text/code file")
  const file = resolve(value)
  if (!TEXT_EXTENSIONS.has(extname(file).toLowerCase()) || SENSITIVE_COMPONENT.test(basename(file))) {
    throw inputError("requires an allowed text/code extension and a non-credential name")
  }
  try {
    await assertPath(file)
    const before = await lstat(file)
    if (!before.isFile() || before.nlink !== 1 || (before.mode & 0o022) !== 0
      || (process.getuid && before.uid !== process.getuid())) {
      throw inputError("must be an owner-controlled regular file without hardlinks or group/world write permission")
    }
    if (before.size > SOURCE_USAGE_LIMITS.fileBytes) throw inputError("exceeds the file byte limit")
    if (before.size > remainingBytes) throw inputError("exceeds the total byte limit")
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) throw inputError("changed before inspection")
      const bytes = Buffer.alloc(Math.min(SOURCE_USAGE_LIMITS.fileBytes, remainingBytes) + 1)
      let length = 0
      while (length < bytes.length) {
        const read = await handle.read(bytes, length, bytes.length - length, null)
        if (read.bytesRead === 0) break
        length += read.bytesRead
      }
      if (length > SOURCE_USAGE_LIMITS.fileBytes) throw inputError("exceeds the file byte limit")
      if (length > remainingBytes) throw inputError("exceeds the total byte limit")
      const after = await handle.stat()
      await assertPath(file)
      const selected = await lstat(file)
      if (await realpath(file) !== file || selected.dev !== opened.dev || selected.ino !== opened.ino
        || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
        throw inputError("changed during inspection")
      }
      let text: string
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)) }
      catch { throw inputError("must be valid UTF-8 text") }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) throw inputError("contains non-text bytes")
      if (CREDENTIAL_CONTENT.test(text)) throw inputError("contains credential-like material")
      return { text, bytes: length, identity: `${opened.dev}:${opened.ino}` }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (error instanceof ConfigurationError) throw error
    throw inputError("could not be safely inspected")
  }
}

function referenceCount(text: string, tool: string): number {
  let count = 0
  let offset = 0
  while (offset < text.length) {
    const index = text.indexOf(tool, offset)
    if (index < 0) break
    const before = Array.from(text.slice(Math.max(0, index - 2), index)).at(-1)
    const after = Array.from(text.slice(index + tool.length, index + tool.length + 2))[0]
    if ((!before || !IDENTIFIER_CHARACTER.test(before)) && (!after || !IDENTIFIER_CHARACTER.test(after))) count += 1
    offset = index + tool.length
  }
  return count
}

export async function inspectSourceUsageMigration(
  sourceId: string,
  files: readonly string[],
): Promise<SourceUsageMigrationReport> {
  if (files.length === 0 || files.length > SOURCE_USAGE_LIMITS.files) throw inputError("exceeds the file selection limit or has no files")
  const plan = await createMigrationPlan(sourceId)
  const tools = plan.mappings.flatMap((mapping) => mapping.sourceTools.map((tool) => ({ tool, mapping })))
    .sort((left, right) => left.tool.localeCompare(right.tool))
  const found = new Map<string, { mapping: MigrationOutcomeMapping; files: { ordinal: number; occurrences: number }[]; occurrences: number }>()
  const identities = new Set<string>()
  let bytesInspected = 0
  let totalReferences = 0
  for (const [index, file] of files.entries()) {
    const selected = await readSelectedFile(file, SOURCE_USAGE_LIMITS.totalBytes - bytesInspected)
    if (identities.has(selected.identity)) throw inputError("selects the same file more than once")
    identities.add(selected.identity)
    bytesInspected += selected.bytes
    if (bytesInspected > SOURCE_USAGE_LIMITS.totalBytes) throw inputError("exceeds the total byte limit")
    for (const { tool, mapping } of tools) {
      const occurrences = referenceCount(selected.text, tool)
      if (occurrences === 0) continue
      totalReferences += occurrences
      if (totalReferences > SOURCE_USAGE_LIMITS.references) throw inputError("exceeds the reference limit")
      const previous = found.get(tool) || { mapping, files: [], occurrences: 0 }
      previous.occurrences += occurrences
      previous.files.push({ ordinal: index + 1, occurrences })
      found.set(tool, previous)
    }
  }
  const report: SourceUsageMigrationReport = {
    format: "guildcontrol.source-usage-migration.v1",
    status: "references-inspected",
    source: plan.source,
    target: plan.target,
    migrationPlanDigest: plan.planDigest,
    filesInspected: files.length,
    bytesInspected,
    references: [...found].sort(([left], [right]) => left.localeCompare(right)).map(([sourceTool, evidence]) => ({ sourceTool, ...evidence })),
    runtimeUsageVerified: false,
    completeMigrationCoverage: false,
    sourceRetained: false,
    sourceExecuted: false,
    limitations: [
      "Exact lexical references may occur in comments, examples, strings, or inactive code; runtime usage is not verified.",
      "Only explicitly selected files and exact audited tool names are inspected; dynamic, escaped, generated, aliased, or unselected references are outside coverage.",
      "File ordinals follow input order. Paths, source snippets, and source-byte hashes are omitted; source is not retained or executed.",
      "Credential path and content checks are conservative safeguards, not a complete secret detector. Select only known credential-free source files.",
      "Outcome mappings preserve release-level scope, review requirements, exclusions, and limitations; arguments and configuration are not translated.",
      ...plan.limitations,
    ],
  }
  if (Buffer.byteLength(JSON.stringify(report, null, 2), "utf8") > SOURCE_USAGE_LIMITS.outputBytes) throw inputError("exceeds the output byte limit")
  return report
}
