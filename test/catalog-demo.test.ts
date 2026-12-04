import assert from "node:assert/strict"
import test from "node:test"
import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { createDiscordCatalogServer, inspectDiscordCatalog } from "../src/catalog.js"
import { parseCliArguments } from "../src/cli.js"

const demoTool = "demo_channel_visibility"

function visibility(result: { structuredContent?: unknown }): unknown {
  const content = result.structuredContent
  assert.ok(content && typeof content === "object" && "visibility" in content)
  return content.visibility
}

test("demo launch is exclusive to the interactive catalog", () => {
  const launch = { command: "catalog", check: false, demo: true, json: false }
  assert.deepEqual(parseCliArguments(["catalog", "--demo"]), launch)
  assert.deepEqual(parseCliArguments(["catalog", "-d"]), launch)
  for (const flags of [["--check"], ["--json"], ["--html", "out.html"], ["--demo"]]) {
    assert.throws(() => parseCliArguments(["catalog", "--demo", ...flags]))
  }
})

test("catalog demo advertises every production contract and the offline visibility sample", async () => {
  const server = createDiscordCatalogServer({ demo: true })
  const client = new Client({ name: "sample-visitor", version: "1" })
  const [visitor, host] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(host)
    await client.connect(visitor)
    assert.match(client.getInstructions() ?? "", /demo_channel_visibility/)
    const { tools } = await client.listTools()
    const production = await inspectDiscordCatalog()
    const advertised = new Map(tools.map(tool => [tool.name, tool]))
    assert.equal(tools.length, production.tools.length + 1)
    for (const tool of production.tools) {
      assert.deepEqual(advertised.get(tool.name), tool, tool.name)
    }
    const sample = tools.find(tool => tool.name === demoTool)
    assert.equal(sample?.annotations?.readOnlyHint, true)
    assert.equal(sample?.annotations?.openWorldHint, false)
    const run = (args: Record<string, unknown>) => client.callTool({ name: demoTool, arguments: args })
    const preview = await run({})
    assert.ok(!preview.isError)
    assert.deepEqual(visibility(preview), [
      { role: "@everyone", before: false, after: true },
      { role: "Staff", before: true, after: true },
    ])
    assert.match(JSON.stringify(preview.content), /sample guild/i)
    assert.match(JSON.stringify(preview.content), /@everyone.*deny.*allow/i)
    const restricted = await run({ destination: "Staff archive" })
    assert.match(JSON.stringify(restricted.content), /@everyone: deny, Staff: allow/)
    assert.deepEqual(visibility(restricted), [
      { role: "@everyone", before: false, after: false },
      { role: "Staff", before: true, after: true },
    ])
    const loss = await run({ channel: "#welcome", destination: "Staff archive" })
    assert.deepEqual(visibility(loss), [
      { role: "@everyone", before: true, after: false },
      { role: "Staff", before: true, after: true },
    ])
    assert.deepEqual((await run({})).structuredContent, preview.structuredContent)
    for (const args of [{ destination: "elsewhere" }, { guildId: "unexpected" }]) {
      assert.equal((await run(args)).isError, true)
    }
    for (const name of [...tools.filter(tool => tool.name !== demoTool).map(tool => tool.name), "unknown_tool"]) {
      const result = await client.callTool({ name, arguments: {} })
      assert.equal(result.isError, true)
      assert.match(JSON.stringify(result.structuredContent), /CATALOG_ONLY/)
      assert.match(JSON.stringify(result.structuredContent), /demo_channel_visibility/)
    }
  } finally {
    await client.close()
    await server.close()
  }
})
