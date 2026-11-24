import assert from "node:assert/strict"
import { chmod, link, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { PublicTemplateService } from "../src/public-template-service.js"

const CODE = "Private_source_fixture"
async function fixture(run: (file:string,root:string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(await realpath(homedir()), ".guildcontrol-template-test-"))
  try { const file=join(root,"code"); await writeFile(file, CODE+"\n", {mode:0o600}); await run(file,root) } finally { await rm(root,{recursive:true,force:true}) }
}
function raw(code = CODE) { return {code, usage_count:1, is_dirty:false, serialized_source_guild:{roles:[{id:0,name:CODE,permissions:"0"}],channels:[]}} }

test("public template sources are private process references and inspect without content persistence", async () => fixture(async file => {
  let calls=0
  const service = new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate:async code=>{calls++;assert.equal(code,CODE);return raw()}}})
  const inventory=await service.listSources()
  assert.equal(inventory.sources.length,1)
  const encoded=JSON.stringify(inventory)
  for(const forbidden of [CODE,file]) assert.equal(encoded.includes(forbidden),false)
  assert.match(inventory.sources[0]!.sourceRef,/^ptemplate_hmac_sha256_[a-f0-9]{64}$/u)
  const result=await service.inspect(inventory.sources[0]!.sourceRef)
  assert.equal(JSON.stringify(result).includes(CODE),false)
  assert.equal(calls,1)
  const other = new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate:async()=>{throw Error("must not fetch")}}})
  await assert.rejects(other.inspect(inventory.sources[0]!.sourceRef))
}))

test("public template authority precedes file I/O and source selection is exact", async () => {
  let calls=0
  const service=new PublicTemplateService({assertReadable:()=>{throw Error("disabled")},codeFiles:["/does-not-exist"],client:{getTemplate:async()=>{calls++;return raw()}}})
  await assert.rejects(service.listSources(),/disabled/u)
  await assert.rejects(service.inspect("ptemplate_hmac_sha256_"+"a".repeat(64)),/disabled/u)
  assert.equal(calls,0)
})

test("public template references reject changed files before and during HTTP and late revocation", async () => fixture(async file => {
  let calls=0,enabled=true,change=false,revoke=false
  const service=new PublicTemplateService({assertReadable:()=>{if(!enabled)throw Error("disabled")},codeFiles:[file],client:{getTemplate:async()=>{calls++;if(change)await writeFile(file,"Other_template");if(revoke)enabled=false;return raw()}}})
  const first=(await service.listSources()).sources[0]!.sourceRef
  await writeFile(file,"Other_template")
  await assert.rejects(service.inspect(first))
  assert.equal(calls,0)
  await writeFile(file,CODE)
  const second=(await service.listSources()).sources[0]!.sourceRef
  change=true
  await assert.rejects(service.inspect(second))
  assert.equal(calls,1)
  change=false;await writeFile(file,CODE)
  const third=(await service.listSources()).sources[0]!.sourceRef
  revoke=true
  await assert.rejects(service.inspect(third),/disabled/u)
}))

test("public template files require canonical private single-link owned custody and conservative grammar", async () => fixture(async (file,root) => {
  const make=(path=file)=>new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[path],client:{getTemplate:async()=>raw()}})
  for(const content of ["",CODE+"\n\n",CODE+"\r\n","../code","x".repeat(129),"x".repeat(257)]){await writeFile(file,content);await assert.rejects(make().listSources(),error=>!String(error).includes(file))}
  await writeFile(file,CODE);await chmod(file,0o644);await assert.rejects(make().listSources());await chmod(file,0o600)
  const alias=join(root,"alias");await symlink(file,alias);await assert.rejects(make(alias).listSources())
  const hard=join(root,"hard");await link(file,hard);await assert.rejects(make().listSources());await rm(hard)
  const badParent=join(root,"shared");await mkdir(badParent,{mode:0o777});await chmod(badParent,0o777);const child=join(badParent,"code");await writeFile(child,CODE,{mode:0o600});await assert.rejects(make(child).listSources())
}))

test("public template native and projector failures do not disclose paths or codes", async () => fixture(async file=>{
  const service=new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate:async()=>{throw new Error(file+CODE)}}})
  const ref=(await service.listSources()).sources[0]!.sourceRef
  await assert.rejects(service.inspect(ref),error=>{const text=String(error);return !text.includes(file)&&!text.includes(CODE)&&!Object.hasOwn(error as object,"cause")})
}))


test("public template custody captures native ports without function metadata callbacks",async()=>fixture(async file=>{
  let callbacks=0
  const getTemplate=async()=>raw()
  Object.defineProperty(getTemplate,"bind",{get(){callbacks++;throw Error("private callback")}})
  const service=new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate}})
  const ref=(await service.listSources()).sources[0]!.sourceRef
  await service.inspect(ref)
  assert.equal(callbacks,0)
}))


test("public template custody rejects accessor configuration without executing callbacks",()=>{
  let callbacks=0
  const forbidden=Object.defineProperty([],"0",{enumerable:true,get(){callbacks++;throw Error("private accessor")}})
  assert.throws(()=>new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[],client:{getTemplate:async()=>raw()},forbiddenTexts:forbidden}))
  assert.equal(callbacks,0)
  for(const path of ["/private/line\nfeed","/private/"+"x".repeat(4096)])assert.throws(()=>new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[path],client:{getTemplate:async()=>raw()}}))
})

test("public template custody refuses a known credential as code before registration or HTTP",async()=>fixture(async file=>{
  let calls=0
  await writeFile(file,"prefixConfidentialValueSuffix")
  const service=new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],forbiddenTexts:["ConfidentialValue"],client:{getTemplate:async()=>{calls++;throw Error("must not fetch")}}})
  await assert.rejects(service.listSources(),error=>!String(error).includes("ConfidentialValue"))
  assert.equal(calls,0)
}))

test("public template custody admits ASCII code bytes without a UTF8 BOM",async()=>fixture(async file=>{
  await writeFile(file,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(CODE)]))
  const service=new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate:async()=>raw()}})
  await assert.rejects(service.listSources())
}))

test("public template inventory binds explicit source count and fixed limitations",async()=>fixture(async file=>{
  const service=new PublicTemplateService({assertReadable:()=>undefined,codeFiles:[file],client:{getTemplate:async()=>raw()}})
  const inventory=await service.listSources()
  assert.equal((inventory as unknown as {sourceCount:number}).sourceCount,inventory.sources.length)
  assert.deepEqual((inventory as unknown as {limitations:string[]}).limitations,["process-local-references","file-changes-invalidate-references","caller-retention-outside-connector-control"])
}))
