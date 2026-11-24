import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"
import type { ApplicationTagChangeRequest } from "../src/application-tag-service.js"
import type { RequestOptions } from "../src/types.js"

const APPLICATION = "900000000000000001"
const BOT = "900000000000000002"
const OTHER_APPLICATION = "900000000000000003"
const DIGEST = `hmac-sha256:${"a".repeat(64)}`
const request = (tags: readonly string[] = ["builder", "managed"]): ApplicationTagChangeRequest => ({ acknowledgeGlobalApplicationChange: true, operationKey: "application-tags-facade-operation", reviewReason: "Review the exact application labels", tags })

async function fixture(context: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), "guildcontrol-app-tags-facade-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const config = loadFixtureConfig({ token: "synthetic-application-tags-token", stateHome: root, capabilities: { applicationTagAudit: true, applicationTagChanges: true } })
  const state = { applicationId: APPLICATION, tags: ["managed"] as string[] | undefined, writes: 0, gets: 0 }
  const service = new ConnectorService({ config, clientOptions: { fetchImplementation: async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, "https://discord.com")
    assert.equal(url.search, "")
    const method = options?.method ?? "GET"
    const application = () => ({ id: state.applicationId, name: "Private application name", description: "Private application description", flags: 0, bot_public: false, bot_require_code_grant: false, bot: { id: BOT, bot: true, username: "Private bot name" }, ...(state.tags === undefined ? {} : { tags: state.tags }) })
    if (url.pathname === "/api/v10/applications/@me") {
      if (method === "PATCH") {
        const body = JSON.parse(String(options?.body)) as Record<string, unknown>
        assert.deepEqual(Object.keys(body), ["tags"])
        assert.deepEqual(body.tags, [...body.tags as string[]].sort())
        state.writes++
        state.tags = [...body.tags as string[]].reverse()
      } else { assert.equal(method, "GET"); state.gets++ }
      return Response.json(application())
    }
    if (url.pathname === "/api/v10/users/@me") { assert.equal(method, "GET"); return Response.json({ id: BOT, bot: true, username: "Private bot name" }) }
    throw new Error("Unexpected controlled application route")
  } } })
  return { root, config, state, service }
}

test("application tags facade uses native sparse membership replacement, clearing and complete readback", async context => {
  const f = await fixture(context)
  assert.equal(typeof f.service.getCurrentApplicationTags, "function", "Application tag audit needs its dedicated facade")
  const audit = await f.service.getCurrentApplicationTags()
  assert.deepEqual(audit.tags, ["managed"])
  assert.equal(audit.coverage, "reported")
  const value = request()
  const plan = await f.service.planApplicationTagChange(value)
  assert.equal(f.state.writes, 0)
  assert.equal((await f.service.executeApplicationTagChange(value, plan.digest)).status, "completed")
  assert.equal(f.state.writes, 1)
  assert.deepEqual((await f.service.getCurrentApplicationTags()).tags, ["builder", "managed"])
  const noop = { ...value, operationKey: "application-tags-facade-noop", tags: ["managed", "builder"] }
  const noopPlan = await f.service.planApplicationTagChange(noop)
  assert.equal(noopPlan.writeRequired, false)
  assert.equal((await f.service.executeApplicationTagChange(noop, noopPlan.digest)).status, "already-current")
  assert.equal(f.state.writes, 1)
  const clear = { ...value, operationKey: "application-tags-facade-clear", tags: [] }
  const clearPlan = await f.service.planApplicationTagChange(clear)
  assert.equal((await f.service.executeApplicationTagChange(clear, clearPlan.digest)).status, "completed")
  assert.equal(f.state.writes, 2)
  const files: string[] = []
  async function collect(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await collect(child)
      else files.push(await readFile(child, "utf8"))
    }
  }
  await collect(f.root)
  assert.doesNotMatch(files.join("\n"), /builder|managed|Private application|Private bot|Review the exact|"tags"|facade-operation/u)
})

test("application tags facade treats omitted tags as unavailable and does not reuse cached identity", async context => {
  const f = await fixture(context)
  assert.equal(typeof f.service.getCurrentApplicationTags, "function")
  await f.service.getApplicationPosture()
  f.state.applicationId = OTHER_APPLICATION
  await assert.rejects(f.service.getCurrentApplicationTags())
  f.state.applicationId = APPLICATION
  f.state.tags = undefined
  const audit = await f.service.getCurrentApplicationTags()
  assert.equal(audit.coverage, "omitted")
  assert.equal(audit.tags, null)
  await assert.rejects(f.service.planApplicationTagChange(request()))
  assert.equal(f.state.writes, 0)
})

test("application tags facade rejects callback-bearing request options and digest before provider contact", async context => {
  const f = await fixture(context)
  let callbacks = 0
  for (const method of ["planApplicationTagChange", "executeApplicationTagChange"] as const) {
    assert.equal(typeof f.service[method], "function")
    const invoke = (value: ApplicationTagChangeRequest, options: RequestOptions) => method === "executeApplicationTagChange" ? f.service[method](value, DIGEST, options) : f.service[method](value, options)
    await assert.rejects(invoke({ ...request(), get tags() { callbacks++; return ["changed"] } }, {}))
    await assert.rejects(invoke(request(), { get signal(): AbortSignal { callbacks++; throw new Error("Private signal callback") } }))
  }
  await assert.rejects(f.service.executeApplicationTagChange(request(), { toString() { callbacks++; return DIGEST } } as unknown as string))
  assert.equal(callbacks, 0)
  assert.equal(f.state.gets, 0)
  assert.equal(f.state.writes, 0)
})
