import assert from "node:assert/strict"
import test from "node:test"
import { WriteCoordinationQuarantinedError } from "../src/errors.js"
import type { GuildRuntimeEmbedMessagePlan } from "../src/index.js"
import { RUNTIME_IDS, RUNTIME_LITERAL, RUNTIME_ORIGIN, runtimeIntegrationFixture, runtimeRequest } from "./guild-runtime-embed-integration-fixture.js"

const originalFetch = globalThis.fetch
let globalCalls = 0
test.before(() => { globalThis.fetch = async () => { globalCalls++; throw Error("Unexpected global provider access") } })
test.after(() => { globalThis.fetch = originalFetch; assert.equal(globalCalls, 0) })

test("guild runtime real facade freezes a mixed native effect before pending audit advances the clock", async context => {
  const f = await runtimeIntegrationFixture(context), service = f.create(), request = runtimeRequest()
  const plan: GuildRuntimeEmbedMessagePlan = await service.planEmbedMessage(request)
  assert.equal(plan.embedFormat, "timed-rich")
  assert.equal(plan.writeRequired, true)
  assert.deepEqual(plan.target.runtimeTimestampEmbedIndexes, [0, 3])
  assert.equal(plan.target.presentation.embeds[0]?.timestamp, null)
  assert.equal(plan.target.presentation.embeds[0]?.timestampMode, "execution-now")
  const beforeOffset = f.state.offset
  const result = await service.executeEmbedMessage(request, plan.digest)
  assert.equal(result.status, "completed"); assert.equal(f.state.writes, 1); assert.equal(f.state.pendingCount, 1)
  assert.equal(f.state.offset, beforeOffset + 60_000)
  const wire = f.state.wires[0]!, embeds = wire.embeds as Record<string, unknown>[]
  const runtimeTime = embeds[0]!.timestamp
  assert.equal(typeof runtimeTime, "string"); assert.equal(embeds[3]!.timestamp, runtimeTime)
  assert.ok(Date.parse(String(runtimeTime)) < Date.parse("2026-11-24T00:01:00.000Z"))
  assert.equal(embeds[1]!.timestamp, RUNTIME_LITERAL); assert.equal(Object.hasOwn(embeds[2]!, "timestamp"), false)
  assert.deepEqual(embeds[3]!.footer, { text: "Private footer", icon_url: `${RUNTIME_ORIGIN}/footer.png` })
  const clocks = f.state.clockCalls, records = await f.durableText()
  assert.doesNotMatch(records, /Private |approved\.example|runtime-integration-operation|"embedFormat"|"embeds"|"content"|timestampMode/u)
  f.state.clockDisabled = true
  const verified = await f.create().verifyEmbedMessage(request)
  assert.equal(verified.status, "verified"); assert.equal(verified.requestMatched, true)
  assert.equal(f.state.clockCalls, clocks); assert.equal(f.state.writes, 1); assert.equal(await f.durableText(), records)
  await assert.rejects(f.create().executeEmbedMessage(request, plan.digest)); assert.equal(f.state.writes, 1)
})

test("guild runtime facade edits preserve, replace and clear captions and never lower runtime intent to no-op", async context => {
  const f = await runtimeIntegrationFixture(context), service = f.create()
  const original = runtimeRequest({ embeds: [{ title: "Private initial", timestampMode: "execution-now" }] })
  const created = await service.executeEmbedMessage(original, (await service.planEmbedMessage(original)).digest)
  for (const [index, content] of [undefined, "Private replacement", ""].entries()) {
    const edit = runtimeRequest({ action: "edit", messageId: created.messageId, operationKey: `runtime-integration-edit-${index}` })
    if (content === undefined) Reflect.deleteProperty(edit, "content"); else edit.content = content
    const plan = await service.planEmbedMessage(edit)
    assert.equal(plan.status, "planned"); assert.equal(plan.writeRequired, true)
    const expected = content === undefined ? original.content : content
    assert.equal((await service.executeEmbedMessage(edit, plan.digest)).status, "completed")
    assert.equal(f.state.wires.at(-1)?.content, expected)
    assert.equal((await f.create().verifyEmbedMessage(edit)).status, "verified")
  }
  assert.equal(f.state.writes, 4)
})

test("guild runtime facade refuses raw fractional drift independently in native acknowledgement and readback", async context => {
  for (const phase of ["response", "readback"] as const) {
    const f = await runtimeIntegrationFixture(context), service = f.create(), request = runtimeRequest({ operationKey: `runtime-integration-drift-${phase}` })
    const plan = await service.planEmbedMessage(request)
    f.state.transform = (message, active) => {
      if (active !== phase) return message
      const embeds = structuredClone(message.embeds) as Record<string, unknown>[]
      embeds[1]!.timestamp = "2020-01-01T00:00:00.123999Z"
      return { ...message, embeds }
    }
    await assert.rejects(service.executeEmbedMessage(request, plan.digest), WriteCoordinationQuarantinedError)
    assert.equal(f.state.writes, 1)
    assert.match(await f.durableText(), /"status":"uncertain"/u)
  }
})

test("guild runtime facade captures hostile mode and layout before identity or callback access", async context => {
  const f = await runtimeIntegrationFixture(context), service = f.create()
  let callbacks = 0
  for (const method of ["planEmbedMessage", "verifyEmbedMessage", "executeEmbedMessage"] as const) {
    for (const value of [Object.defineProperty(runtimeRequest(), "embedFormat", { enumerable: true, get() { callbacks++; return "timed-rich" } }), runtimeRequest({ embeds: [Object.defineProperty({}, "timestampMode", { enumerable: true, get() { callbacks++; return "execution-now" } })] })]) {
      await assert.rejects(method === "executeEmbedMessage" ? service[method](value, `hmac-sha256:${"f".repeat(64)}`) : service[method](value))
    }
  }
  assert.equal(callbacks, 0); assert.equal(f.state.clockCalls, 0); assert.equal(f.state.writes, 0)
  assert.equal(RUNTIME_IDS.channel, runtimeRequest().channelId)
})
