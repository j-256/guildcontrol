import assert from "node:assert/strict"
import test from "node:test"
import { PassThrough } from "node:stream"
import { Client, ReadBuffer, serializeMessage, type Transport } from "@modelcontextprotocol/client"
import { runGuildControlServer } from "../src/mcp.js"
import type { ConnectorService } from "../src/service.js"
import { PublicTemplateError } from "../src/public-template-client.js"
import { ScopePolicy } from "../src/policy.js"
import { loadFixtureConfig } from "./config-fixture.js"
import { projectPublicGuildTemplate, compareGuildTemplateStructures } from "../src/public-template-analysis.js"

const REF="ptemplate_hmac_sha256_"+"a".repeat(64)
function transport(input:PassThrough,output:PassThrough):Transport {
  const reader=new ReadBuffer()
  const result:Transport={async start(){output.on("data",chunk=>{reader.append(chunk);for(;;){const value=reader.readMessage();if(value===null)break;result.onmessage?.(value)}})},async send(value){input.write(serializeMessage(value))},async close(){input.end();reader.clear();result.onclose?.()}}
  return result
}
async function fixture(context:test.TestContext,maxBytes?:number){
  const config=loadFixtureConfig({token:"synthetic-public-template-token",tools:{toolsets:["guild-templates"]},...(maxBytes?{limits:{mcpReadResponseMaxBytes:maxBytes}}:{})})
  const snapshot=projectPublicGuildTemplate({code:"synthetic-code",usage_count:0,is_dirty:false,serialized_source_guild:{roles:[{id:0,name:"Visitors",permissions:"0"}],channels:[{id:0,type:0,name:"welcome",parent_id:null,topic:null}]}})
  const control={calls:0,invalid:false,failure:false,oversized:false,invalidCount:false,httpStatus:null as number|null}
  const service={describePolicy:()=>new ScopePolicy(config).describe(),async listPublicTemplateSources(){control.calls++;if(control.failure)throw Error("PRIVATE_PROVIDER_CODE_AND_PATH");return {schemaVersion:1,kind:"public-template-source-inventory",sources:[{sourceRef:REF}],sourceCount:control.invalidCount?2:1,limitations:["process-local-references","file-changes-invalidate-references","caller-retention-outside-connector-control"],privacy:"private-code-files-opaque-process-references",persistence:"none",...(control.invalid?{code:"PRIVATE_PROVIDER_CODE_AND_PATH"}:{})}},async inspectPublicGuildTemplate(){control.calls++;if(control.httpStatus!==null)throw new PublicTemplateError("read-failed",control.httpStatus);if(control.oversized)return projectPublicGuildTemplate({code:"synthetic-code",serialized_source_guild:{roles:[],channels:Array.from({length:50},(_,id)=>({id,type:0,name:`channel-${id}`,topic:"private-long-topic".repeat(220),parent_id:null}))}});if(control.failure)throw Error("PRIVATE_PROVIDER_CODE_AND_PATH");return control.invalid?{...snapshot,code:"PRIVATE_PROVIDER_CODE_AND_PATH"}:snapshot},async compareGuildTemplateStructures(value:Parameters<typeof compareGuildTemplateStructures>[0]){control.calls++;return compareGuildTemplateStructures(value)}} as unknown as ConnectorService
  const input=new PassThrough(),output=new PassThrough()
  const server=runGuildControlServer({config,service,stdin:input,stdout:output,stderr:{write:()=>true}})
  const client=new Client({name:"public-template-protocol",version:"1.0.0"},{capabilities:{},versionNegotiation:{mode:{pin:"2026-07-28"}}})
  await client.connect(transport(input,output));context.after(async()=>{await client.close();await server.close()})
  return {client,control,snapshot}
}

test("public template MCP advertises typed read-only source inspection and pure comparison",async context=>{
  const f=await fixture(context),catalog=await f.client.listTools()
  for(const name of ["list_public_template_sources","inspect_public_guild_template","compare_guild_template_structures"]){const tool=catalog.tools.find(tool=>tool.name===name);assert.ok(tool);assert.equal(tool.annotations?.readOnlyHint,true);assert.equal(tool.annotations?.destructiveHint,false);assert.ok(tool.outputSchema)}
  const listed=await f.client.callTool({name:"list_public_template_sources",arguments:{}})
  assert.equal(listed.isError,undefined);assert.equal((listed.structuredContent as {sources:unknown[]}).sources.length,1)
  const inspected=await f.client.callTool({name:"inspect_public_guild_template",arguments:{sourceRef:REF}})
  assert.equal(inspected.isError,undefined);assert.equal((inspected.structuredContent as {kind:string}).kind,"public-guild-template-analysis")
  const compared=await f.client.callTool({name:"compare_guild_template_structures",arguments:{left:{kind:"analysis",snapshot:f.snapshot},right:{kind:"analysis",snapshot:f.snapshot}}})
  assert.equal(compared.isError,undefined);assert.doesNotMatch(JSON.stringify(compared),/Visitors|welcome/u)
})

test("public template MCP rejects raw codes, paths and malformed comparisons before facade",async context=>{
  const f=await fixture(context)
  for(const value of [{name:"list_public_template_sources",arguments:{path:"/private/file"}},{name:"inspect_public_guild_template",arguments:{code:"private-code"}},{name:"inspect_public_guild_template",arguments:{sourceRef:"tref_hmac_sha256_"+"a".repeat(64)}},{name:"compare_guild_template_structures",arguments:{left:{kind:"analysis",snapshot:{}},right:{kind:"analysis",snapshot:{}}}}]) assert.equal((await f.client.callTool(value)).isError,true)
  assert.equal(f.control.calls,0)
})

test("public template MCP withholds malformed outputs and provider errors",async context=>{
  const f=await fixture(context)
  for(const flag of ["invalid","failure"] as const){f.control[flag]=true;for(const name of ["list_public_template_sources","inspect_public_guild_template"]){const result=await f.client.callTool({name,arguments:name==="list_public_template_sources"?{}:{sourceRef:REF}});assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_PROVIDER_CODE_AND_PATH/u)}f.control[flag]=false}
})


test("public template MCP preserves only fixed content-free HTTP diagnostics",async context=>{
  const f=await fixture(context);f.control.httpStatus=429
  const result=await f.client.callTool({name:"inspect_public_guild_template",arguments:{sourceRef:REF}})
  assert.equal(result.isError,true)
  const data=result.structuredContent as {status:string,error:{code:string,statusCode:number}}
  assert.equal(data.status,"rate-limited");assert.equal(data.error.code,"PUBLIC_TEMPLATE_READ_FAILED");assert.equal(data.error.statusCode,429)
})

test("public template MCP withholds a complete oversized graph without partial arrays",async context=>{
  const f=await fixture(context,64*1024);f.control.oversized=true
  const result=await f.client.callTool({name:"inspect_public_guild_template",arguments:{sourceRef:REF}})
  assert.equal(result.isError,true)
  const data=result.structuredContent as {status:string}
  assert.equal(data.status,"response-too-large")
  assert.doesNotMatch(JSON.stringify(result),/private-long-topic|channel-0|"graph"/u)
})


test("public template MCP refuses mismatched source inventory counts",async context=>{
  const f=await fixture(context);f.control.invalidCount=true
  const result=await f.client.callTool({name:"list_public_template_sources",arguments:{}})
  assert.equal(result.isError,true)
  assert.equal(Object.hasOwn(result.structuredContent!,"sources"),false)
})
