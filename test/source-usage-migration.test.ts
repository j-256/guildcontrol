import assert from "node:assert/strict"
import { chmod, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { parseCliArguments, runCli } from "../src/cli.js"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

async function selectedFile(content: string, run: (file: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "guildcontrol-source-usage-"))
  try {
    const file = join(directory, "selected.ts")
    await writeFile(file, content)
    await run(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function cli(args: string[]) {
  let stdout = ""
  let stderr = ""
  const status = await runCli({
    args,
    environment: {},
    stdout: { write(value: string | Uint8Array) { stdout += String(value); return true } },
    stderr: { write(value: string | Uint8Array) { stderr += String(value); return true } },
  })
  return { status, stdout, stderr }
}

test("source usage maps exact references without returning source content or claiming execution", async () => {
  await selectedFile('throw new Error("MUST_NOT_EXECUTE");\nconst text = "post_message post_message other_post_message post_message_extra fetch_messages"\n', async (file) => {
    const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--json"])
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, "")
    const report = JSON.parse(result.stdout)
    assert.equal(report.status, "references-inspected")
    assert.deepEqual(report.references.map(({ sourceTool, occurrences }: { sourceTool: string; occurrences: number }) => [sourceTool, occurrences]), [["fetch_messages", 1], ["post_message", 2]])
    assert.equal(report.filesInspected, 1)
    assert.equal(report.runtimeUsageVerified, false)
    assert.equal(report.completeMigrationCoverage, false)
    assert.equal(report.references.find(({ sourceTool }: { sourceTool: string }) => sourceTool === "post_message").mapping.disposition, "review-required")
    assert.doesNotMatch(result.stdout, /MUST_NOT_EXECUTE|selected\.ts|other_post_message|post_message_extra/)
    assert.equal(result.stdout.includes(file), false)
  })
})

test("source usage requires an audited exact source and explicit finite file selection", () => {
  assert.throws(() => parseCliArguments(["migrate", "usage", "targeted-reader@1.0.0"]), /file/i)
  assert.throws(() => parseCliArguments(["migrate", "usage", "unknown@1", "--file", "example.ts"]), /source/i)
})

for (const kind of ["symlink", "parent-symlink", "directory", "hardlink", "writable", "binary", "utf8", "credential-name", "credential-content", "large", "missing"] as const) {
  test(`source usage rejects ${kind} without returning paths or partial findings`, async () => {
    await selectedFile("post_message", async (file) => {
      const directory = join(file, "..")
      let selected = file
      if (kind === "symlink") { selected = join(directory, "linked.ts"); await symlink(file, selected) }
      if (kind === "parent-symlink") { await mkdir(join(directory, "real")); await writeFile(join(directory, "real", "file.ts"), "post_message"); await symlink(join(directory, "real"), join(directory, "alias")); selected = join(directory, "alias", "file.ts") }
      if (kind === "directory") selected = directory
      if (kind === "hardlink") { selected = join(directory, "hard.ts"); await link(file, selected) }
      if (kind === "writable") await chmod(file, 0o666)
      if (kind === "binary") await writeFile(file, Buffer.from([0, 1, 2]))
      if (kind === "utf8") await writeFile(file, Buffer.from([0xff, 0xfe]))
      if (kind === "credential-name") { selected = join(directory, ".env.ts"); await writeFile(selected, "SECRET_SENTINEL") }
      if (kind === "credential-content") await writeFile(file, 'const token = "SECRET_SENTINEL"; post_message')
      if (kind === "large") await writeFile(file, "x".repeat(262145))
      if (kind === "missing") selected = join(directory, "absent.ts")
      const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--file", selected, "--json"])
      assert.equal(result.status, 2)
      assert.match(result.stdout + result.stderr, /Source usage input/)
      assert.doesNotMatch(result.stdout + result.stderr, /SECRET_SENTINEL|post_message/)
      assert.equal((result.stdout + result.stderr).includes(directory), false)
    })
  })
}

test("source usage has no-match evidence without claiming missing runtime tools", async () => {
  await selectedFile("const unrelated = true", async (file) => {
    const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--json"])
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).references, [])
    assert.equal(JSON.parse(result.stdout).completeMigrationCoverage, false)
  })
})

test("source usage rejects file and reference limits rather than truncating", async () => {
  assert.throws(() => parseCliArguments(["migrate", "usage", "targeted-reader@1.0.0", ...Array.from({ length: 33 }, (_, i) => ["--file", `file${i}.ts`]).flat()]), /limit|maximum/i)
  await selectedFile("post_message ".repeat(4097), async (file) => {
    const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--json"])
    assert.equal(result.status, 2)
    assert.match(result.stdout + result.stderr, /limit/i)
  })
})

test("source usage accepts documented option forms and keeps help on stdout", async () => {
  for (const flag of ["-h", "--help"]) {
    const result = await cli(["migrate", "usage", flag])
    assert.equal(result.status, 0)
    assert.equal(result.stderr, "")
    assert.match(result.stdout, /--file/)
    assert.match(result.stdout, /runtime/)
  }
  for (const args of [
    ["migrate", "usage", "--file=example.ts", "targeted-reader@1.0.0", "--json"],
    ["migrate", "usage", "-jfexample.ts", "targeted-reader@1.0.0"],
    ["migrate", "usage", "targeted-reader@1.0.0", "--", "-example.ts"],
  ]) assert.equal(parseCliArguments(args).command, "migrate")
  for (const args of [["--file="], ["--file"], ["--wat"], ["--json", "--json"]]) {
    assert.throws(() => parseCliArguments(["migrate", "usage", "targeted-reader@1.0.0", ...args]))
  }
})


test("source usage rejects aggregate bytes, duplicate files, and unsupported extensions", async () => {
  await selectedFile("post_message", async (file) => {
    const directory = join(file, "..")
    const files = []
    for (let index = 0; index < 9; index += 1) {
      const selected = join(directory, `input${index}.ts`)
      await writeFile(selected, " ".repeat(262144))
      files.push(selected)
    }
    const aggregate = await cli(["migrate", "usage", "targeted-reader@1.0.0", ...files.flatMap((selected) => ["--file", selected]), "--json"])
    assert.equal(aggregate.status, 2)
    assert.match(aggregate.stdout + aggregate.stderr, /total byte limit/)
    const duplicate = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--file", file, "--json"])
    assert.equal(duplicate.status, 2)
    assert.match(duplicate.stdout + duplicate.stderr, /same file/)
    const unsupported = join(directory, "selected.pem")
    await writeFile(unsupported, "post_message")
    const rejected = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", unsupported, "--json"])
    assert.equal(rejected.status, 2)
    assert.match(rejected.stdout + rejected.stderr, /extension/)
  })
})

test("source usage preserves ordinal counts across files and Unicode identifier boundaries", async () => {
  await selectedFile("post_message post_messageπ πpost_message post_message𐐀 𐐀post_message", async (file) => {
    const second = join(file, "..", "second.md")
    await writeFile(second, "post_message fetch_messages")
    const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--file", second, "--json"])
    assert.equal(result.status, 0, result.stderr)
    const references = JSON.parse(result.stdout).references
    assert.deepEqual(references[1].files, [{ ordinal: 1, occurrences: 1 }, { ordinal: 2, occurrences: 1 }])
    assert.equal(references[1].occurrences, 2)
    const human = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", second])
    assert.equal(human.status, 0)
    assert.match(human.stdout, /post_message.*review-required/)
    assert.match(human.stdout, /runtime usage is not verified/)
    assert.equal(human.stdout.includes(second), false)
  })
})

test("source usage excludes references inside Unicode joiner identifiers", async () => {
  await selectedFile("x\u200cpost_message post_message\u200cx x\u200dpost_message post_message\u200dx", async (file) => {
    const result = await cli(["migrate", "usage", "targeted-reader@1.0.0", "--file", file, "--json"])
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).references, [])
  })
})


test("source usage bounds mapping output instead of returning a truncated report", async () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(({ id }) => id === "cappyeo@0.34.1")
  assert.ok(source)
  await selectedFile(source.sourceTools.join(" "), async (file) => {
    const files = [file]
    for (let index = 1; index < 17; index += 1) {
      const selected = join(file, "..", `references${index}.ts`)
      await writeFile(selected, source.sourceTools.join(" "))
      files.push(selected)
    }
    const result = await cli(["migrate", "usage", source.id, ...files.flatMap((selected) => ["--file", selected]), "--json"])
    assert.equal(result.status, 2)
    assert.match(result.stdout + result.stderr, /output byte limit/)
    assert.doesNotMatch(result.stdout + result.stderr, /references-inspected/)
  })
})


test("source usage preserves filenames after the option terminator", () => {
  const parsed = parseCliArguments(["migrate", "usage", "targeted-reader@1.0.0", "--", "-j", "-h", "--file=literal.ts"])
  assert.equal(parsed.command, "migrate")
  if (parsed.command !== "migrate" || parsed.action !== "usage") assert.fail("Expected source usage selection")
  assert.deepEqual(parsed.files, ["-j", "-h", "--file=literal.ts"])
})
