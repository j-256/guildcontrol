import assert from "node:assert/strict"
import test from "node:test"

import { PublicGuildTemplateClient, PUBLIC_TEMPLATE_RESPONSE_MAX_BYTES } from "../src/public-template-client.js"

const CODE = "Private_fixture-code"
function response(code = CODE): Response { return Response.json({ code, serialized_source_guild: { roles: [], channels: [] } }) }

test("public template client uses one anonymous fixed-origin exact GET", async () => {
  let calls = 0
  const client = new PublicGuildTemplateClient({ fetch: async (url, init) => {
    calls++
    assert.equal(String(url), `https://discord.com/api/v10/guilds/templates/${CODE}`)
    assert.equal(init?.method, "GET")
    assert.equal(init?.redirect, "error")
    assert.equal(new Headers(init?.headers).has("authorization"), false)
    assert.equal(init?.body, undefined)
    return response()
  } })
  assert.equal((await client.getTemplate(CODE) as { code: string }).code, CODE)
  assert.equal(calls, 1)
})

test("public template client requires exact200 and matching code with private diagnostics", async () => {
  for (const status of [201, 204, 301, 403, 404, 429, 500]) {
    let calls = 0
    const client = new PublicGuildTemplateClient({ fetch: async () => { calls++; return new Response(status === 204 ? null : CODE, { status }) } })
    await assert.rejects(client.getTemplate(CODE), error => {
      assert.equal((error as { status: number }).status, status)
      assert.equal(String(error).includes(CODE), false)
      assert.equal(Object.hasOwn(error as object, "cause"), false)
      return true
    })
    assert.equal(calls, 1)
  }
  for (const body of [{ code: "wrong" }, [], null, { serialized_source_guild: {} }]) {
    await assert.rejects(new PublicGuildTemplateClient({ fetch: async () => Response.json(body) }).getTemplate(CODE))
  }
})

test("public template client rejects invalid codes/options before network and suppresses provider causes", async () => {
  let calls = 0
  const client = new PublicGuildTemplateClient({ fetch: async () => { calls++; throw new Error(CODE) } })
  for (const code of ["", ".", "../x", "a/b", "x?y", "x\ny", "x".repeat(129)]) await assert.rejects(client.getTemplate(code))
  await assert.rejects(client.getTemplate(CODE, Object.create({ signal: new AbortController().signal })))
  assert.equal(calls, 0)
  await assert.rejects(client.getTemplate(CODE), error => !String(error).includes(CODE) && !Object.hasOwn(error as object, "cause"))
  assert.equal(calls, 1)
})

test("public template client bounds complete streamed UTF8 JSON without truncation", async () => {
  const prefix = JSON.stringify({ code: CODE, padding: "" })
  const exact = prefix.replace('"padding":""', `"padding":"${"x".repeat(PUBLIC_TEMPLATE_RESPONSE_MAX_BYTES - Buffer.byteLength(prefix))}"`)
  assert.equal(Buffer.byteLength(exact), PUBLIC_TEMPLATE_RESPONSE_MAX_BYTES)
  assert.equal((await new PublicGuildTemplateClient({ fetch: async () => new Response(exact) }).getTemplate(CODE) as { code:string }).code, CODE)
  for (const bytes of [Buffer.from(exact + " "), Buffer.from([0xff]), Buffer.from("{")]) {
    await assert.rejects(new PublicGuildTemplateClient({ fetch: async () => new Response(bytes) }).getTemplate(CODE))
  }
})

test("public template client captures cancellation without leaking abort reason", async () => {
  const controller = new AbortController()
  const reason = new Error(CODE)
  controller.abort(reason)
  let calls = 0
  const client = new PublicGuildTemplateClient({ fetch: async () => { calls++; return response() } })
  await assert.rejects(client.getTemplate(CODE, { signal: controller.signal }), error => !String(error).includes(CODE))
  assert.equal(calls, 0)
})

test("public template client normalizes unreadable response streams to private diagnostics",async()=>{
  const locked=response();locked.body!.getReader()
  const client=new PublicGuildTemplateClient({fetch:async()=>locked})
  await assert.rejects(client.getTemplate(CODE),error=>(error as {code?:string}).code==="invalid-response"&&!Object.hasOwn(error as object,"cause"))
})
