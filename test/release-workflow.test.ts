import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

const workflow = readFileSync(".github/workflows/release.yml", "utf8")
const tag = "v1.2.3"

function script(name: string) {
  const step = workflow.split(`      - name: ${name}\n`)[1]
  assert.ok(step, name)
  const body = step.split("        run: |\n")[1]?.split(/\n(?=\S| {2,8}\S)/)[0]
  assert.ok(body)
  return body.replace(/^          /gm, "")
}

function execute(source: string, extra: Record<string, string> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "release-test-"))
  const output = join(directory, "output")
  try {
    const result = spawnSync("bash", ["-euo", "pipefail"], {
      cwd: directory,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        GITHUB_REF: "refs/tags/" + tag,
        GITHUB_RUN_ID: "123",
        RELEASE_TAG: tag,
        RUNNER_TEMP: directory,
        ...extra,
      },
      input: source,
      timeout: 5000,
    })
    assert.ifError(result.error)
    return { ...result, outputs: existsSync(output) ? readFileSync(output, "utf8") : "" }
  } finally {
    rmSync(directory, { force: true, recursive: true })
  }
}

test("only an observed public version can advance the automatic release", () => {
  const observe = script("Observe public npm version")
  const scenario = (responses: string, env = {}) => execute(`
    curl() {
      test "\${!#}" = https://registry.npmjs.org/guildctl/1.2.3 || exit 2
      echo "\${responses%% *}"
    }
    sleep() {
      if [[ "$responses" = *" "* ]]; then responses=\${responses#* }; else SECONDS=7200; fi
    }
    ${observe}`, { responses, ...env })
  const published = scenario("404 429 503 200")
  assert.equal(published.status, 0, published.stderr)
  assert.equal(published.outputs, "published=true\n")
  const late = scenario("404")
  assert.equal(late.status, 0, late.stderr)
  assert.equal(late.outputs, "published=false\n")
  assert.match(late.stdout, /evidence_run_id=123/)
  for (const stopped of [scenario("403"), scenario("200", { GITHUB_REF: "refs/heads/main" })]) {
    assert.notEqual(stopped.status, 0)
    assert.equal(stopped.outputs, "")
  }
})

test("promotion checks signed inputs and rejects different public bytes before publishing", () => {
  const verify = script("Verify promotion prerequisites")
  const compare = (content: string) => execute(`
    mkdir release
    echo signed > release/guildctl-1.2.3.tgz
    node() { echo "$1"; }
    bash() { echo "$1"; }
    curl() { echo "$content" > public.tgz; }
    ${verify}`, { content })
  const match = compare("signed")
  assert.equal(match.status, 0, match.stderr)
  assert.match(match.stdout, /verify-promotion-evidence\.sh\nscripts\/check-published-artifacts\.mjs/)
  assert.equal(compare("different").status, 1)
})
