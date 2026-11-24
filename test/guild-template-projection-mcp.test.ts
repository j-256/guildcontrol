import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import { ScopePolicy } from "../src/policy.js"
import type { ConnectorService } from "../src/service.js"
import { projectPublicGuildTemplate } from "../src/public-template-analysis.js"
import { normalizeGuildScaffoldRequest, type GuildScaffoldRequest } from "../src/guild-scaffold-service.js"
import { normalizeGuildBlueprintRequest, type GuildBlueprintRequest } from "../src/guild-blueprint-service.js"
import { guildTemplateProjectionInputSchema } from "../src/guild-template-projection.js"
import { loadFixtureConfig } from "./config-fixture.js"

const TOOL="compile_guild_template_projection",TOKEN="synthetic-template-projection-mcp-token",GUILD="100000000000000001"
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
  const snapshot=projectPublicGuildTemplate({usage_count:0,is_dirty:false,serialized_source_guild:{verification_level:0,roles:[{id:0,name:"Readers",permissions:"1024",color:0,hoist:false,mentionable:false,managed:false}],channels:[{id:0,type:0,name:"readers",parent_id:null,topic:null,nsfw:false,rate_limit_per_user:0,permission_overwrites:[]}]}})
  return {snapshot,guildId:GUILD,auditReason:"Prepare selected layout",operationKey:"projection-protocol",roles:[{ref:"role:0"}],channels:[{ref:"channel:0"}],acknowledgeNewAccessModel:true,acknowledgeTargetDefaults:true,...extra}
}
async function fixture(context:test.TestContext,maxBytes?:number){
  const config=loadFixtureConfig({token:TOKEN,tools:{toolsets:["guild-blueprints"]},storage:{publicTemplateCodeFiles:["/private/unread-template-source"]},...(maxBytes?{limits:{mcpReadResponseMaxBytes:maxBytes}}:{})})
  const service={describePolicy:()=>new ScopePolicy(config).describe()} as unknown as ConnectorService
  const input=new PassThrough(),output=new PassThrough(),server=runGuildControlServer({config,service,stdin:input,stdout:output,stderr:{write:()=>true}})
  const client=new Client({name:"template-projection-protocol",version:"1.0.0"},{capabilities:{},versionNegotiation:{mode:{pin:"2026-07-28"}}})
  await client.connect(transport(input,output));context.after(async()=>{await client.close();await server.close()})
  return {client,config}
}

test("template projection MCP is a typed local compiler with no source or write authority",async context=>{
  const f=await fixture(context),catalog=await f.client.listTools(),tool=catalog.tools.find(row=>row.name===TOOL)
  assert.ok(tool);assert.equal(tool.annotations?.readOnlyHint,true);assert.equal(tool.annotations?.openWorldHint,false);assert.equal(tool.annotations?.destructiveHint,false);assert.ok(tool.outputSchema)
  for(const field of ["code","path","sourceRef","acknowledgeReparenting"])assert.equal(Object.hasOwn(tool.inputSchema.properties!,field),false)
  const result=await f.client.callTool({name:TOOL,arguments:request()});assert.equal(result.isError,undefined)
  const data=result.structuredContent as {status:string,targetKind:string,nextTool:string,request:GuildScaffoldRequest}
  assert.equal(data.status,"ready");assert.equal(data.targetKind,"scaffold");assert.equal(data.nextTool,"plan_guild_scaffold")
  assert.equal(normalizeGuildScaffoldRequest(data.request).guildId,GUILD)
})

test("template projection MCP emits a blueprint only for a genuine selected phase",async context=>{
  const f=await fixture(context),result=await f.client.callTool({name:TOOL,arguments:request({settingsFields:["verificationLevel"]})})
  assert.equal(result.isError,undefined)
  const data=result.structuredContent as {status:string,targetKind:string,nextTool:string,request:GuildBlueprintRequest,blueprintPreview:{status:string,authority:{writeAuthorityGranted:boolean}}}
  assert.equal(data.status,"ready");assert.equal(data.targetKind,"blueprint");assert.equal(data.nextTool,"plan_guild_blueprint");assert.equal(normalizeGuildBlueprintRequest(data.request).guildId,GUILD)
  assert.equal(data.blueprintPreview.status,"previewed");assert.equal(data.blueprintPreview.authority.writeAuthorityGranted,false)
})

test("template projection MCP preserves review requirements and refuses private authored controls",async context=>{
  const f=await fixture(context)
  const pending=await f.client.callTool({name:TOOL,arguments:request({acknowledgeNewAccessModel:undefined})})
  assert.equal(pending.isError,undefined)
  const data=pending.structuredContent as {status:string,request:unknown,nextTool:unknown}
  assert.equal(data.status,"review-required");assert.equal(data.request,null);assert.equal(data.nextTool,null)
  for(const extra of [{operationKey:TOKEN},{auditReason:TOKEN},{roles:[{ref:"role:0",name:TOKEN}]},{code:"private-template-code"},{acknowledgeReparenting:true}]){
    const result=await f.client.callTool({name:TOOL,arguments:request(extra)})
    assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),new RegExp(TOKEN))
  }
})

test("template projection MCP withholds a complete oversized ready artifact",async context=>{
  const f=await fixture(context,64*1024)
  const base=request(),snapshot=projectPublicGuildTemplate({serialized_source_guild:{verification_level:0,roles:[{id:0,name:"Readers",permissions:"1024",color:0,hoist:false,mentionable:false,managed:false}],channels:Array.from({length:20},(_,id)=>({id,type:0,name:`channel-${id}`,parent_id:null,topic:"界".repeat(1024),nsfw:false,rate_limit_per_user:0,permission_overwrites:[]}))}})
  const result=await f.client.callTool({name:TOOL,arguments:{...base,snapshot,channels:Array.from({length:20},(_,id)=>({ref:`channel:${id}`})),settingsFields:["verificationLevel"]}})
  assert.equal(result.isError,true)
  const data=result.structuredContent as {status:string}
  assert.equal(data.status,"response-too-large")
  assert.equal(Object.hasOwn(data,"request"),false)
  assert.doesNotMatch(JSON.stringify(result),/界界界/u)
})


test("template projection MCP publishes the strict schema and keeps every argument-validation issue private",async context=>{
  const f=await fixture(context),tool=(await f.client.listTools()).tools.find(row=>row.name===TOOL)!
  assert.deepEqual(tool.inputSchema,guildTemplateProjectionInputSchema["~standard"].jsonSchema.input({target:"draft-2020-12"}))
  const missing:Record<string,unknown>={...request()};delete missing.guildId
  const messages:string[]=[]
  for(const input of [missing,{...request(),optionalLabel:"caller label"},{...request(),[TOKEN]:"caller data"},{...request(),roles:[{ref:TOKEN}]}]){
    const result=await f.client.callTool({name:TOOL,arguments:input})
    assert.equal(result.isError,true)
    const message=result.content.filter(part=>part.type==="text").map(part=>part.text).join("\n")
    messages.push(message)
    assert.doesNotMatch(message,/optionalLabel|guildId/u)
    assert.doesNotMatch(message,new RegExp(TOKEN))
    assert.ok(Buffer.byteLength(message)<2048)
  }
  assert.equal(new Set(messages).size,1)
})
