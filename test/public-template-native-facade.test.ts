import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { PublicGuildTemplateClient } from "../src/public-template-client.js"
import { ConnectorService } from "../src/service.js"
import { loadFixtureConfig } from "./config-fixture.js"

const CODE="Private_native_facade_source"
const TOKEN="synthetic-public-native-facade-token"

test("public template native-to-facade composition is anonymous and separately authorized",async context=>{
  const root=await mkdtemp(join(await realpath(homedir()),".guildcontrol-template-native-facade-"))
  context.after(()=>rm(root,{recursive:true,force:true}))
  const file=join(root,"source");await writeFile(file,CODE,{mode:0o600})
  const config=loadFixtureConfig({token:TOKEN,capabilities:{publicTemplateAudit:true},storage:{publicTemplateCodeFiles:[file]},tools:{toolsets:["guild-templates"]}})
  let publicCalls=0,managedCalls=0,status=200
  const client=new PublicGuildTemplateClient({fetch:async(url,init)=>{
    publicCalls++;assert.equal(String(url),`https://discord.com/api/v10/guilds/templates/${CODE}`);assert.equal(init?.method,"GET");assert.equal(new Headers(init?.headers).has("authorization"),false)
    return Response.json({code:CODE,usage_count:1,is_dirty:false,creator:{username:TOKEN},serialized_source_guild:{roles:[{id:0,name:CODE,permissions:0},{id:1,name:TOKEN,permissions:"8"}],channels:[{id:0,type:0,name:"welcome",parent_id:null}] }},{status})
  }})
  const service=new ConnectorService({config,publicTemplateClient:client,clientOptions:{fetchImplementation:async()=>{managedCalls++;throw Error(TOKEN)}}})
  const source=(await service.listPublicTemplateSources()).sources[0]!.sourceRef
  const inspected=await service.inspectPublicGuildTemplate(source)
  const compared=service.compareGuildTemplateStructures({left:{kind:"analysis",snapshot:inspected},right:{kind:"analysis",snapshot:inspected}})
  for(const forbidden of [CODE,TOKEN,file])assert.equal(JSON.stringify({inspected,compared}).includes(forbidden),false)
  assert.equal(publicCalls,1);assert.equal(managedCalls,0)
  status=201
  await assert.rejects(service.inspectPublicGuildTemplate(source),error=>!String(error).includes(CODE)&&!String(error).includes(TOKEN))
  assert.equal(publicCalls,2);assert.equal(managedCalls,0)
  await writeFile(file,TOKEN)
  await assert.rejects(service.listPublicTemplateSources(),error=>!String(error).includes(TOKEN))
  assert.equal(publicCalls,2);assert.equal(managedCalls,0)
})
