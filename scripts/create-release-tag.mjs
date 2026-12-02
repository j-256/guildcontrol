import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { invariant, readJson, REPOSITORY_ROOT, run } from "./release-lib.mjs"

const REPOSITORY = "j-256/guildcontrol"
const WORKFLOWS = new Map([
  ["ci.yml", ["Release runtime tests", "CI gate", "Publish documentation portal"]],
  ["codeql.yml", ["JavaScript and TypeScript"]],
])
const USAGE = "Usage: npm run release:tag -- VERSION FULL_COMMIT_SHA [--check]\nVerify the release commit and create its protected GitHub tag. Use --check for a read-only check."

export function verifyRun(report, sha, workflow, requiredJobs) {
  invariant(report.headSha === sha && report.headBranch === "main" && report.event === "push", `Expected a main push for ${sha}`)
  invariant(report.status === "completed" && report.conclusion === "success", `${workflow} must have succeeded on ${sha}`)
  for (const name of requiredJobs) {
    const matches = report.jobs.filter(job => job.name === name)
    invariant(matches.length === 1 && matches[0].status === "completed" && matches[0].conclusion === "success", `${workflow} requires a successful ${name} job on ${sha}`)
  }
}

async function gh(args) {
  const result = await run("gh", args, { capture: true, allowedExitCodes: [0, 1, 2, 4] })
  invariant(result.code === 0, result.stderr.trim() || "GitHub request failed")
  return JSON.parse(result.stdout)
}

async function createTag(args) {
  if (args.includes("--help") || args.includes("-h")) return console.log(USAGE)
  const check = args.includes("--check")
  const [version, sha, ...extra] = args.filter(arg => arg !== "--check")
  invariant(!extra.length && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) && /^[a-f0-9]{40}$/.test(sha), USAGE)
  const head = await run("git", ["rev-parse", "HEAD"], { capture: true })
  const status = await run("git", ["status", "--porcelain"], { capture: true })
  invariant(head.stdout.trim() === sha && !status.stdout.trim(), "Check out the exact release commit with a clean working tree")
  const pkg = await readJson(resolve(REPOSITORY_ROOT, "package.json"))
  invariant(pkg.version === version, "Version differs from the checked-out package")
  for (const [workflow, requiredJobs] of WORKFLOWS) {
    const runs = await gh(["run", "list", "--repo", REPOSITORY, "--workflow", workflow, "--branch", "main", "--event", "push", "--commit", sha, "--limit", "1", "--json", "databaseId"])
    invariant(runs.length === 1, `Missing ${workflow} main push run for ${sha}`)
    const report = await gh(["run", "view", String(runs[0].databaseId), "--repo", REPOSITORY, "--json", "headBranch,headSha,event,status,conclusion,jobs"])
    verifyRun(report, sha, workflow, requiredJobs)
  }
  await run(process.execPath, ["scripts/check-public-documentation.mjs"])
  const ref = `refs/tags/v${version}`
  if (check) return console.log(`Verified ${ref} candidate ${sha}`)
  const created = await gh(["api", "--method", "POST", `repos/${REPOSITORY}/git/refs`, "-f", `ref=${ref}`, "-f", `sha=${sha}`])
  invariant(created.ref === ref && created.object?.sha === sha, "Unexpected tag creation response")
  console.log(`Created ${ref} at ${sha}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createTag(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
