import assert from "node:assert/strict"
import test from "node:test"
import { Ajv2020 } from "ajv/dist/2020.js"
import { toJSONSchema } from "zod"
import { stableString } from "../src/normalize.js"
import { webhookThreadChangePlanInputSchema, webhookThreadChangeExecuteInputSchema, privateWebhookThreadChangeInput, parseWebhookThreadChangePlan, WEBHOOK_THREAD_CHANGE_MCP_INVALID } from "../src/webhook-thread-change-mcp-contract.js"
import { webhookThreadMessageChangeVerificationKey, webhookThreadMessageChangeRequestDigest } from "../src/webhook-thread-message-change-service.js"
import { reviewedWebhookThreadFixture } from "./reviewed-webhook-thread-fixture.js"

const request = { guildId: "100", parentChannelId: "200", webhookId: "300", threadId: "600", messageId: "700", action: "edit" as const, operationKey: "thread-change-contract-key", reviewReason: "Review exact edit", acknowledgeWebhookMessageChange: true as const, acknowledgeLimitedVisibleEvidence: true as const, content: "Changed text", notifyUserIds: [], suppressEmbeds: true as const }

test("thread change input has closed XOR actions and published acknowledgement boundaries", () => {
  const validate = new Ajv2020({ strict: false }).compile(toJSONSchema(webhookThreadChangePlanInputSchema))
  assert.equal(validate(request), true)
  assert.equal(validate({ ...request, token: "not-accepted" }), false)
  const { acknowledgeLimitedVisibleEvidence: _ack, ...missing } = request
  assert.equal(validate(missing), false)
  assert.equal(webhookThreadChangePlanInputSchema.safeParse({ ...request, suppressEmbeds: false }).success, false)
  assert.equal(webhookThreadChangePlanInputSchema.safeParse({ ...request, action: "delete", acknowledgeIrreversibleDeletion: true }).success, false)
  assert.equal(webhookThreadChangeExecuteInputSchema.safeParse({ ...request, planDigest: "hmac-sha256:" + "a".repeat(64) }).success, true)
  assert.equal(webhookThreadChangePlanInputSchema.safeParse({ ...request, planDigest: "hmac-sha256:" + "a".repeat(64) }).success, false)
})

test("thread change Standard Schema errors are pathless and hostile getters stay uncalled", async () => {
  const schema = privateWebhookThreadChangeInput(webhookThreadChangePlanInputSchema)
  const failure = await schema["~standard"].validate({ ...request, credentialFile: "/private/operator-custody" })
  assert.deepEqual(failure, { issues: [{ message: WEBHOOK_THREAD_CHANGE_MCP_INVALID }] })
  let invoked = 0
  const hostile = { ...request }
  Object.defineProperty(hostile, "content", { enumerable: true, get() { invoked++; throw Error("private graph") } })
  assert.deepEqual(await schema["~standard"].validate(hostile), failure)
  assert.equal(invoked, 0)
})

test("complete thread change review display is authenticated before confirmation", async context => {
  const f = await reviewedWebhookThreadFixture(context)
  const service = f.create({ allowWebhookThreadEdits: true, webhookThreadEditIds: new Set(["600"]) })
  const plan = await service.planWebhookThreadMessageChange(request)
  const key = webhookThreadMessageChangeVerificationKey("private-bot-fixture"), pins = { applicationId: "500", botId: "400" }
  const digest = webhookThreadMessageChangeRequestDigest(key, "500", "400", request)
  assert.equal(stableString(parseWebhookThreadChangePlan(plan, request, pins, digest, key)), stableString(plan))
  for (const change of [ { before: { ...plan.before, content: "forged display" } }, { after: { ...plan.after!, content: "forged edit" } }, { warnings: ["forged warning"] }, { requiredPermissions: ["VIEW_CHANNEL"] }, { noOp: true }, { messageId: "701" } ]) assert.throws(() => parseWebhookThreadChangePlan({ ...plan, ...change }, request, pins, digest, key))
})
