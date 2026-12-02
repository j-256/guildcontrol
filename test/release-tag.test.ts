import assert from "node:assert/strict"
import test from "node:test"

const modulePath = "../scripts/create-release-tag.mjs"
const { verifyRun } = await import(modulePath) as { verifyRun(report: unknown, sha: string, workflow: string, jobs: string[]): void }

const sha = "a".repeat(40)
const required = ["Release runtime tests", "CI gate", "Publish documentation portal"]
const success = { status: "completed", conclusion: "success" }
const report = { ...success, headSha: sha, headBranch: "main", event: "push", jobs: required.map(name => ({ name, ...success })) }
test("release tags require passing push checks on the exact main commit", () => {
  assert.doesNotThrow(() => verifyRun(report, sha, "ci.yml", required))
  for (const override of [
    { headSha: "b".repeat(40) }, { headBranch: "other" }, { event: "pull_request" },
    { status: "in_progress" }, { conclusion: "failure" }, { jobs: report.jobs.slice(1) },
    { jobs: [...report.jobs, report.jobs[0]] },
  ]) assert.throws(() => verifyRun({ ...report, ...override }, sha, "ci.yml", required))
  for (const conclusion of ["failure", "skipped", "cancelled", "neutral", ""]) {
    const jobs = [{ ...report.jobs[0], conclusion }, ...report.jobs.slice(1)]
    assert.throws(() => verifyRun({ ...report, jobs }, sha, "ci.yml", required))
  }
})
