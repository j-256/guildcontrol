import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import type { GuildLayoutPreviewResult } from "../src/guild-layout-preview.js"
import { runGuildControlServer } from "../src/mcp.js"
import { ScopePolicy } from "../src/policy.js"
import type { ConnectorService } from "../src/service.js"
import { projectPublicGuildTemplate } from "../src/public-template-analysis.js"
import { loadFixtureConfig } from "./config-fixture.js"

const TOOL="preview_guild_layout",TOKEN="synthetic-layout-preview-mcp-token",GUILD="100000000000000001"
let globalCalls=0
const originalFetch=globalThis.fetch
test.before(()=>{globalThis.fetch=async()=>{globalCalls++;throw Error("Unexpected provider access")}})
test.after(()=>{globalThis.fetch=originalFetch;assert.equal(globalCalls,0)})
function transport(input:PassThrough,output:PassThrough):Transport {
  const reader=new ReadBuffer()
  const result:Transport={async start(){output.on("data",chunk=>{reader.append(chunk);for(;;){const value=reader.readMessage();if(value===null)break;result.onmessage?.(value)}})},async send(value){input.write(serializeMessage(value))},async close(){input.end();reader.clear();result.onclose?.()}}
  return result
}
function request(extra:Record<string,unknown>={}){
  const snapshot=projectPublicGuildTemplate({serialized_source_guild:{roles:[{id:0,name:"Everyone",permissions:"3072",color:0},{id:1,name:"Readers",permissions:"1024",color:16711680}],channels:[{id:0,type:0,name:"readers",parent_id:null,topic:null,permission_overwrites:[]}]}})
  return {kind:"analysis",snapshot,everyoneRoleRef:"role:0",roleRefs:["role:1"],...extra}
}

async function fixture(context:test.TestContext,maxBytes?:number){
  const config=loadFixtureConfig({token:TOKEN,tools:{toolsets:["guild-blueprints"]},storage:{publicTemplateCodeFiles:["/private/unread-template-source"]},...(maxBytes?{limits:{mcpReadResponseMaxBytes:maxBytes}}:{})})
  const service={describePolicy:()=>new ScopePolicy(config).describe()} as unknown as ConnectorService
  const input=new PassThrough(),output=new PassThrough(),server=runGuildControlServer({config,service,stdin:input,stdout:output,stderr:{write:()=>true}})
  const client=new Client({name:"layout-preview-protocol",version:"1.0.0"},{capabilities:{},versionNegotiation:{mode:{pin:"2026-07-28"}}})
  await client.connect(transport(input,output));context.after(async()=>{await client.close();await server.close()})
  return {client,config}
}

test("layout preview MCP exposes a strict typed local role-layout review without source or write authority",async context=>{
  const f=await fixture(context),catalog=await f.client.listTools(),tool=catalog.tools.find(row=>row.name===TOOL)
  assert.ok(tool);assert.equal(tool.annotations?.readOnlyHint,true);assert.equal(tool.annotations?.destructiveHint,false);assert.equal(tool.annotations?.openWorldHint,false);assert.ok(tool.outputSchema)
  const encoded=JSON.stringify(tool.inputSchema)
  assert.match(encoded,/everyoneRoleRef/u);assert.match(encoded,/everyonePermissions/u);assert.match(encoded,/channelPermissionOverwrites/u)
  const branches=(tool.inputSchema.anyOf??tool.inputSchema.oneOf) as {properties:{kind:{const:string},request:Record<string,unknown>}}[]
  const branch=branches.find(row=>row.properties.kind.const==="blueprint")!
  const original=catalog.tools.find(row=>row.name==="preview_guild_blueprint")!.inputSchema
  const structural=(schema:Record<string,unknown>)=>Object.fromEntries(Object.entries(schema).filter(([key])=>key!=="$schema"))
  assert.deepEqual(structural(branch.properties.request),structural(original))
  const result=await f.client.callTool({name:TOOL,arguments:request()});assert.equal(result.isError,undefined)
  const data=result.structuredContent as {kind:string,sourceKind:string,markdown:string,authority:{writeAuthorityGranted:boolean}}
  assert.equal(data.kind,"guild-layout-preview");assert.equal(data.sourceKind,"analysis");assert.equal(data.authority.writeAuthorityGranted,false)
  assert.match(data.markdown,/Readers/u);assert.match(data.markdown,/readers/u)
  assert.ok(result.content.some(row=>row.type==="text"&&row.text===data.markdown))
})

function blueprintRequest() {
  return {
    kind: "blueprint",
    request: {
      guildId: GUILD,
      auditReason: "Review new layout",
      operationKey: "layout-preview-protocol",
      scaffold: {
        roles: [{ key: "reader", name: "Reader", permissions: ["VIEW_CHANNEL", "SEND_MESSAGES"] }],
        channels: [{ key: "chat", kind: "text", name: "chat" }],
      },
      settings: { verificationLevel: "low" },
    },
  }
}

test("layout preview MCP preserves hypothetical baselines and exact-role phase uncertainty", async context => {
  const { client } = await fixture(context)
  const base = blueprintRequest()
  const cases = [
    {
      args: base,
      baseline: "unavailable",
      states: ["unknown", "unknown"],
      phaseCount: 0,
      reasons: ["EVERYONE_PERMISSIONS_UNSPECIFIED", "EVERYONE_PERMISSIONS_UNSPECIFIED"],
    },
    {
      args: { ...base, everyonePermissions: ["VIEW_CHANNEL", "SEND_MESSAGES"] },
      baseline: "hypothetical-new-resources",
      states: ["visible-writable", "visible-writable"],
      phaseCount: 0,
      reasons: [undefined, undefined],
    },
    {
      args: {
        ...base,
        everyonePermissions: [],
        request: {
          ...base.request,
          roleConfigurations: [{ roleId: "300000000000000001", permissions: ["VIEW_CHANNEL"] }],
        },
      },
      baseline: "hypothetical-new-resources",
      states: ["hidden", "unknown"],
      phaseCount: 1,
      reasons: [undefined, "LATER_ROLE_CONFIGURATION"],
    },
  ]
  for (const { args, baseline, states, phaseCount, reasons } of cases) {
    const result = await client.callTool({ name: TOOL, arguments: args })
    assert.equal(result.isError, undefined)
    const data = result.structuredContent as GuildLayoutPreviewResult
    assert.equal(data.sourceKind, "blueprint")
    assert.equal(data.coverage.baseline, baseline)
    assert.deepEqual(data.grid.columns.map(({ kind, ref }) => [kind, ref]), [
      ["everyone", "@everyone"], ["role", "reader"],
    ])
    const chat = data.grid.rows.find(row => row.channelRef === "chat")
    assert.ok(chat)
    assert.deepEqual(chat.cells.map(cell => cell.state), states)
    assert.deepEqual(chat.cells.map(cell => cell.reasonCodes[0]), reasons)
    assert.equal(data.coverage.phaseCounts?.settings, 1)
    assert.equal(data.coverage.phaseCounts?.roleConfigurations, phaseCount)
    assert.equal(data.coverage.reasonCodes.includes("LATER_ROLE_CONFIGURATION"), phaseCount === 1)
    assert.ok(data.coverage.reasonCodes.includes("SETTINGS_OUT_OF_MODEL"))
    assert.doesNotMatch(JSON.stringify(data), /layout-preview-protocol|Review new layout/u)
  }
})

test("layout preview MCP argument validation never echoes unknown keys, paths or credentials", async context => {
  const { client } = await fixture(context)
  const base = request()
  const blueprint = blueprintRequest()
  const settings = (key: string) => ({
    ...blueprint,
    request: {
      ...blueprint.request,
      settings: { ...blueprint.request.settings, systemChannel: { kind: "scaffold", key } },
    },
  })
  const valid = await client.callTool({ name: TOOL, arguments: settings("chat") })
  assert.equal(valid.isError, undefined)
  const malformed = [
    { ...base, snapshot: undefined },
    { ...base, optionalLabel: "unexpected" },
    { ...base, [TOKEN]: "unexpected" },
    { ...base, everyoneRoleRef: TOKEN },
    settings("private-missing-channel"),
  ]
  const messages = []
  for (const args of malformed) {
    const result = await client.callTool({ name: TOOL, arguments: args })
    assert.equal(result.isError, true)
    const text = JSON.stringify(result.content)
    assert.match(text, /Guild layout preview input is invalid or unavailable/u)
    assert.doesNotMatch(text, /optionalLabel|snapshot|everyoneRoleRef|systemChannel|private-missing-channel/u)
    assert.equal(text.includes(TOKEN), false)
    messages.push(text)
  }
  assert.equal(new Set(messages).size, 1)

  const secret = request()
  if (secret.snapshot.graph.roles.state === "value") {
    secret.snapshot.graph.roles.value[1]!.name = { state: "value", value: TOKEN }
  }
  const result = await client.callTool({ name: TOOL, arguments: secret })
  assert.equal(result.isError, undefined)
  assert.equal(JSON.stringify(result).includes(TOKEN), false)
})

test("layout preview MCP withholds synthetic Discord capability URLs in structured and Markdown display", async context => {
  const { client } = await fixture(context)
  const urls = [
    "https://discord.com/api/v10/webhooks/123/mcp-synthetic-versioned-hook",
    "https://discord.com/api/webhooks/123/mcp-synthetic-unversioned-hook",
    "https://cdn.discordapp.com/attachments/12/34/file?ex=1&is=2&hm=mcp-synthetic-cdn",
    "https://media.discordapp.net/attachments/12/34/file?ex=1&is=2&hm=mcp-synthetic-media",
    "https://discord.com/oauth2/authorize?state=mcp-synthetic-oauth",
  ]
  const labels = urls.map(url => `In ${url} text`)
  const topic = labels.join(" / ")
  const snapshot = projectPublicGuildTemplate({
    serialized_source_guild: {
      roles: labels.map((name, id) => ({ id, name, permissions: "0" })),
      channels: [{ id: 0, type: 0, name: labels[0], parent_id: null, topic, permission_overwrites: [] }],
    },
  })
  const blueprint = blueprintRequest()
  const cases = [
    { kind: "analysis", snapshot },
    {
      ...blueprint,
      request: {
        ...blueprint.request,
        scaffold: {
          roles: labels.map((name, index) => ({ key: `reader-${index}`, name })),
          channels: [{ key: "chat", kind: "text", name: "chat", topic }],
        },
      },
    },
  ]
  for (const args of cases) {
    const result = await client.callTool({ name: TOOL, arguments: args })
    assert.equal(result.isError, undefined)
    const data = result.structuredContent as GuildLayoutPreviewResult
    assert.deepEqual(data.roles.map(role => role.name.state), labels.map(() => "withheld"))
    assert.equal(data.sidebar[0]?.topic.state, "withheld")
    if (args.kind === "analysis") assert.equal(data.sidebar[0]?.name.state, "withheld")
    const response = JSON.stringify(result)
    for (const url of urls) assert.equal(response.includes(url), false)
  }
})

test("layout preview MCP rejects scaffold identities that collide with private blueprint values", async context => {
  const { client } = await fixture(context)
  const blueprint = blueprintRequest()
  const operationKey = "synthetic-mcp-operation-key"
  const auditReason = "synthetic-mcp-audit-key"
  const scaffolds = [
    { ...blueprint.request.scaffold, roles: [{ key: operationKey, name: "Reader" }] },
    { ...blueprint.request.scaffold, channels: [{ key: auditReason, kind: "text", name: "chat" }] },
  ]
  for (const scaffold of scaffolds) {
    const args = { ...blueprint, request: { ...blueprint.request, operationKey, auditReason, scaffold } }
    const result = await client.callTool({ name: TOOL, arguments: args })
    assert.equal(result.isError, true)
    assert.match(JSON.stringify(result.content), /Guild layout preview input or result is invalid or unavailable/u)
    const response = JSON.stringify(result)
    assert.equal(response.includes(operationKey), false)
    assert.equal(response.includes(auditReason), false)
  }
})

test("layout preview MCP withholds colliding blueprint labels and topics with valid scaffold identities", async context => {
  const { client } = await fixture(context)
  const blueprint = blueprintRequest()
  const operationKey = "synthetic-mcp-operation-key"
  const auditReason = "Synthetic request audit reason"
  const args = {
    ...blueprint,
    request: {
      ...blueprint.request,
      operationKey,
      auditReason,
      scaffold: {
        roles: [{ key: "reader", name: auditReason }],
        channels: [{ key: "chat", kind: "text", name: "chat", topic: `In ${operationKey} text` }],
      },
    },
  }
  const result = await client.callTool({ name: TOOL, arguments: args })
  assert.equal(result.isError, undefined)
  const data = result.structuredContent as GuildLayoutPreviewResult
  assert.deepEqual(data.roles[0]?.name, { state: "withheld" })
  assert.deepEqual(data.sidebar[0]?.topic, { state: "withheld" })
  const response = JSON.stringify(result)
  assert.equal(response.includes(operationKey), false)
  assert.equal(response.includes(auditReason), false)
})

test("layout preview MCP withholds a whole oversized rendered review",async context=>{
  const f=await fixture(context,64*1024),base=request()
  const snapshot=projectPublicGuildTemplate({serialized_source_guild:{roles:[{id:0,name:"Everyone",permissions:"3072"},{id:1,name:"Readers",permissions:"1024"}],channels:Array.from({length:40},(_,i)=>({id:i,type:0,name:`room-${i}`,parent_id:null,topic:"界".repeat(1024),permission_overwrites:[]}))}})
  const result=await f.client.callTool({name:TOOL,arguments:{...base,snapshot}})
  assert.equal(result.isError,true);assert.equal(JSON.stringify(result).includes("界"),false)
  const budget=result.structuredContent as {status?:string,error?:unknown}|undefined
  assert.equal(budget?.status,"response-too-large")
  assert.ok(budget?.error)
})
