import assert from "node:assert/strict"
import test from "node:test"
import { Ajv2020 } from "ajv/dist/2020.js"
import { z } from "zod"
import { webhookThreadPlanInputSchema, webhookThreadExecuteInputSchema, privateWebhookThreadInput, parseWebhookThreadPlan } from "../src/webhook-thread-mcp-contract.js"
import { webhookThreadPublicationRequestDigest, webhookThreadPublicationVerificationKey } from "../src/webhook-thread-publication-service.js"
import { fixturePublication } from "./webhook-thread-publication-fixture.js"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"

test("webhook thread published and private schemas require exactly one reviewed target", () => {
  for (const schema of [webhookThreadPlanInputSchema, webhookThreadExecuteInputSchema]) {
    const validate = new Ajv2020({ strict: false }).compile(z.toJSONSchema(schema))
    assert.equal(validate(fixturePublication), true, JSON.stringify(validate.errors))
    for (const value of [{ ...fixturePublication, target: { ...fixturePublication.target, threadId: "600" } }, { ...fixturePublication, target: { kind: "new-post", name: "Post", appliedTagIds: [] } }, { ...fixturePublication, rawToken: "private-input" }, { ...fixturePublication, notifyUserIds: ["900", "900"] }]) {
      assert.equal(validate(value), false)
      assert.equal(schema.safeParse(value).success, false)
    }
  }
})

test("webhook thread input wrapper hides unexpected field paths and rejects callbacks", async () => {
  const wrapped = privateWebhookThreadInput(webhookThreadPlanInputSchema)
  const value = { ...fixturePublication, private_secret_path: "do not echo" }
  const result = await wrapped["~standard"].validate(value)
  assert.ok("issues" in result)
  assert.doesNotMatch(JSON.stringify(result), /private_secret_path|do not echo/u)
  let called = 0
  const getter = { ...fixturePublication }
  Object.defineProperty(getter, "content", { get() { called++; throw Error("private callback") } })
  assert.ok("issues" in await wrapped["~standard"].validate(getter))
  assert.equal(called, 0)
})

test("webhook thread plan parser authenticates every displayed field before review", async context => {
  const f = await reviewedWebhookThreadFixture(context), plan = await f.service.planWebhookThreadPublication(fixturePublication)
  const key = webhookThreadPublicationVerificationKey("private-bot-fixture"), digest = webhookThreadPublicationRequestDigest(key, "500", "400", fixturePublication)
  const parse = (value: unknown) => parseWebhookThreadPlan(value, fixturePublication, { applicationId: "500", botId: "400" }, digest, key)
  assert.equal(parse(plan).digest, plan.digest)
  for (const alteration of [{ content: "Changed text" }, { warnings: [] }, { requiredPermissions: ["VIEW_CHANNEL"] }, { archived: false }, { target: { ...plan.target, name: "Other" } }, { guildId: "101" }, { webhookId: "301" }]) assert.throws(() => parse({ ...plan, ...alteration }))
})
