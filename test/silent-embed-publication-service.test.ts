import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import test, { before, after } from "node:test"
import { JsonlActivityLog, type ActivityEntry, type ActivityStore } from "../src/activity-log.js"
import { EmbedMessageService, normalizeEmbedMessageRequest, embedMessageNonce, embedMessageRequestDigest, embedMessageVerificationKey, type EmbedMessageRequest, type EmbedMessageServiceClient } from "../src/embed-message-service.js"
import { EmbedMessageExecutionError, EmbedMessageOperationConflictError, DiscordApiError, WriteCoordinationQuarantinedError } from "../src/errors.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { FileOperationStore, operationKeyHash } from "../src/operation-store.js"
import { DISCORD_PERMISSIONS } from "../src/permissions.js"
import { ScopePolicy } from "../src/policy.js"
import type { DiscordMessage } from "../src/types.js"
import { FileWriteCoordinator, writeResourceTarget } from "../src/write-coordination.js"
import { loadFixtureConfig } from "./config-fixture.js"

const APP="900000000000000001",BOT="900000000000000002",GUILD="100000000000000001",CHANNEL="400000000000000001",MESSAGE="500000000000000001",USER="600000000000000001",REPLY="500000000000000002",ROLE="700000000000000001"
const TIME="2026-11-24T00:00:00.000Z",TOKEN="synthetic-silent-embed-token"
const priorFetch=globalThis.fetch;let globalCalls=0
before(()=>{globalThis.fetch=async()=>{globalCalls++;throw Error("Unexpected global network")}})
after(()=>{globalThis.fetch=priorFetch;assert.equal(globalCalls,0)})
function request(overrides:Record<string,unknown>={}):EmbedMessageRequest{return {action:"create",channelId:CHANNEL,content:"Private caption",embeds:[{title:"Private title"}],operationKey:"silent-embed-operation",delivery:"silent",...overrides} as unknown as EmbedMessageRequest}
async function durableText(path:string):Promise<string>{const parts:string[]=[];for(const row of await readdir(path,{withFileTypes:true}))parts.push(row.isDirectory()?await durableText(join(path,row.name)):await readFile(join(path,row.name),"utf8"));return parts.join("\n")}
async function harness(){
 const root=await mkdtemp(join(tmpdir(),"guildcontrol-silent-")),store=new FileOperationStore(join(root,"operations")),entries:ActivityEntry[]=[],calls:string[]=[]
 const config=loadFixtureConfig({token:TOKEN,identity:{applicationId:APP,botId:BOT},readScope:{guildIds:[GUILD],channelIds:[CHANNEL]},capabilities:{embedMessages:true},scopes:{embedMessageChannelIds:[CHANNEL],mentionUserIds:[USER]},notifications:{userMentions:"allowlist"}})
 const permissions=DISCORD_PERMISSIONS.VIEW_CHANNEL|DISCORD_PERMISSIONS.SEND_MESSAGES|DISCORD_PERMISSIONS.READ_MESSAGE_HISTORY|DISCORD_PERMISSIONS.EMBED_LINKS
 const state={writes:0,coordinates:0,applicationId:APP,botId:BOT,flags:1<<18,permissions,response:null as ((value:DiscordMessage)=>DiscordMessage)|null,readback:null as ((value:DiscordMessage)=>DiscordMessage)|null,failure:null as unknown,message:null as DiscordMessage|null}
 const activity:ActivityStore={async append(entry){entries.push(structuredClone(entry))},async list(){return {entries,file:"/synthetic/activity",skippedLines:0}}}
 const client={
  async getCurrentApplication(){calls.push("application");return {id:state.applicationId,bot:{id:state.botId,bot:true},flags:state.flags}},
  async getCurrentUser(){calls.push("user");return {id:state.botId,bot:true}},
  async getChannel(){calls.push("channel");return {id:CHANNEL,guild_id:GUILD,type:0,permission_overwrites:[]}},
  async getGuild(){return {id:GUILD,owner_id:USER,name:"Private guild"}},
  async getGuildMember(){return {user:{id:BOT,bot:true},roles:[ROLE]}},
  async getGuildRoles(){return [{id:GUILD,name:"@everyone",permissions:"0",managed:false,position:0},{id:ROLE,name:"Private role",permissions:state.permissions.toString(),managed:true,position:1}]},
  async getThreadMember(){throw Error("Unexpected thread")},
  async getSilentEmbedMessage(_channel:string,id:string){calls.push("get");if(id===REPLY)return {id:REPLY,channel_id:CHANNEL,guild_id:GUILD,author:{id:USER,bot:false},content:"Private reply",type:0,timestamp:TIME};assert.ok(state.message);const raw=structuredClone(state.message);return state.readback?state.readback(raw):raw},
  async createSilentEmbedMessage(_channel:string,input:{embeds:unknown[];content?:string;nonce:string;reply?:{messageId:string};allowedMentions:{users?:string[];replied_user:boolean}}){calls.push("post");state.writes++;if(state.failure)throw state.failure;state.message={id:MESSAGE,channel_id:CHANNEL,guild_id:GUILD,author:{id:BOT,bot:true,username:"Private bot"},content:input.content??"",embeds:structuredClone(input.embeds),attachments:[],components:[],sticker_items:[],mentions:(input.allowedMentions.users??[]).map(id=>({id,username:"Private user"})),mention_roles:[],mention_everyone:false,flags:4096,tts:false,pinned:false,type:input.reply?19:0,timestamp:TIME,edited_timestamp:null,nonce:input.nonce,...(input.reply?{message_reference:{message_id:input.reply.messageId,channel_id:CHANNEL,guild_id:GUILD,type:0}}:{})};const raw=structuredClone(state.message);return state.response?state.response(raw):raw},
  async getMessage(){throw Error("Unselected legacy GET")},async createEmbedMessage(){throw Error("Unselected legacy POST")},async editEmbedMessage(){throw Error("Unselected edit")},
 } as unknown as EmbedMessageServiceClient
 const options={activityStore:activity,client,operationStore:store,policy:new ScopePolicy(config),limiter:new InteractionLimiter({maxWritesPerMinute:100,minWriteIntervalMs:0}),clock:()=>new Date(TIME),planKey:new Uint8Array(32).fill(4),verificationKey:embedMessageVerificationKey(TOKEN),silentIdentity:{applicationId:APP,botId:BOT},writeCoordinator:{async run<T>(_intent:unknown,operation:()=>Promise<T>){state.coordinates++;return operation()}}}
 return {root,store,entries,calls,state,client,config,options,service:new EmbedMessageService(options),async cleanup(){await rm(root,{recursive:true,force:true})}}
}

if(process.argv[2]==="--silent-embed-worker"){
 globalThis.fetch=async()=>{globalCalls++;throw Error("Unexpected worker network")}
 await processWorker()
}else{

test("silent embed normalization adds only selected own create delivery and preserves omitted bytes",()=>{
 const selected=normalizeEmbedMessageRequest(request());assert.equal((selected as unknown as {delivery:string}).delivery,"silent")
 const plain=request();Reflect.deleteProperty(plain,"delivery");const legacy=normalizeEmbedMessageRequest(plain);assert.equal(Object.hasOwn(legacy,"delivery"),false)
 assert.notEqual(embedMessageRequestDigest(new Uint8Array(32).fill(9),APP,BOT,selected),embedMessageRequestDigest(new Uint8Array(32).fill(9),APP,BOT,legacy))
 assert.equal(embedMessageNonce(CHANNEL,"silent-embed-operation"),embedMessageNonce(CHANNEL,"silent-embed-operation"))
 for(const delivery of [undefined,null,false,"normal","",4096])assert.throws(()=>normalizeEmbedMessageRequest(request({delivery})))
 assert.throws(()=>normalizeEmbedMessageRequest(request({action:"edit",messageId:MESSAGE,delivery:"silent"})))
})

test("silent embed uses fresh identity and one selected mutation with exact readback",async()=>{
 const h=await harness();try{const value=request(),plan=await h.service.plan(APP,BOT,"unknown",value);assert.equal((plan as unknown as {delivery:string}).delivery,"silent");assert.equal(plan.writeRequired,true);assert.equal((await h.service.execute(APP,BOT,"disabled",value,plan.digest)).status,"completed");assert.equal(h.state.coordinates,1);assert.equal(h.state.writes,1);assert.ok(h.calls.filter(call=>call==="application").length>=3);assert.deepEqual(h.entries.map(entry=>entry.status),["pending","completed"]);assert.doesNotMatch(await durableText(h.root)+JSON.stringify(h.entries),/Private caption|Private title|Private role|Private guild/)}finally{await h.cleanup()}
})

test("silent embed requires immutable configured pins, stable keys and selected ports before provider reads",async()=>{
 for(const mode of ["pins","coordinator","key","port","wrong-call"]){const h=await harness();try{
  const options={...h.options};if(mode==="pins")Reflect.deleteProperty(options,"silentIdentity");if(mode==="coordinator")Reflect.deleteProperty(options,"writeCoordinator");if(mode==="key")Reflect.deleteProperty(options,"verificationKey");if(mode==="port")Reflect.deleteProperty(h.client,"getSilentEmbedMessage")
  const service=new EmbedMessageService(options),value=request()
  if(mode==="coordinator"){const plan=await service.plan(APP,BOT,"enabled",value);h.calls.length=0;await assert.rejects(service.execute(APP,BOT,"enabled",value,plan.digest))}
  else await assert.rejects(async()=>service.plan(mode==="wrong-call"?USER:APP,BOT,"enabled",value))
  assert.deepEqual(h.calls,[]);assert.equal(h.state.writes,0)
 }finally{await h.cleanup()}}
})

test("silent embed refuses inherited/accessor controls and digest objects without callbacks",async()=>{
 const h=await harness();let callbacks=0;try{
  const getter={...request(),get delivery(){callbacks++;return "silent"}},proxy=new Proxy(request(),{getPrototypeOf(){callbacks++;throw Error("PRIVATE_PROXY")}})
  for(const value of [getter,proxy])await assert.rejects(async()=>h.service.plan(APP,BOT,"enabled",value as EmbedMessageRequest))
  await assert.rejects(h.service.execute(APP,BOT,"enabled",request(),{toString(){callbacks++;return "hmac-sha256:"+"0".repeat(64)}} as unknown as string))
  const descriptor=Object.getOwnPropertyDescriptor(Object.prototype,"signal")
  try{Object.defineProperty(Object.prototype,"signal",{configurable:true,get(){callbacks++;return AbortSignal.abort()}});await assert.rejects(async()=>h.service.plan(APP,BOT,"enabled",request(),{}))}finally{if(descriptor)Object.defineProperty(Object.prototype,"signal",descriptor);else Reflect.deleteProperty(Object.prototype,"signal")}
  assert.equal(callbacks,0);assert.deepEqual(h.calls,[])
 }finally{await h.cleanup()}
})

test("silent embed refreshes application intent and every postpending authority frontier",async()=>{
 for(const mode of ["application","intent","permissions","notification"]){const h=await harness();try{
  const value=request(mode==="notification"?{content:`Private <@${USER}>`,notifyUserIds:[USER]}:{}),plan=await h.service.plan(APP,BOT,"enabled",value),append=h.options.activityStore.append
  h.options.activityStore.append=async entry=>{await append(entry);if(entry.status==="pending"){if(mode==="application")h.state.applicationId=USER;if(mode==="intent")h.state.flags=0;if(mode==="permissions")h.state.permissions=0n;if(mode==="notification")(h.config.mentionUserIds as Set<string>).clear()}}
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),EmbedMessageExecutionError)
  assert.equal(h.state.writes,0);assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))?.status,"failed")
 }finally{await h.cleanup()}}
})

test("silent embed keeps full LAST receipt ambiguity pending without foreign terminal settlement",async()=>{
 for(const field of ["timestamp","activityId","requestDigest"]){const h=await harness();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value),get=h.store.get.bind(h.store);let changed=false,finishes=0
  h.store.get=async(...args)=>{const row=await get(...args);if(row?.status==="pending"&&!changed){changed=true;return {...row,[field]:field==="timestamp"?"2026-11-24T00:00:01.000Z":field==="activityId"?"foreign-activity":"hmac-sha256:"+"0".repeat(64)}}return row}
  const finish=h.store.finish.bind(h.store);h.store.finish=async row=>{finishes++;return finish(row)}
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),EmbedMessageExecutionError)
  assert.equal((await get("embed-message",operationKeyHash(value.operationKey)))?.status,"pending");assert.equal(finishes,0);assert.equal(h.state.writes,0);assert.deepEqual(h.entries.map(row=>row.status),["pending"])
 }finally{await h.cleanup()}}
})

test("silent embed refuses final cancellation and local scope revocation after LAST await",async()=>{
 for(const mode of ["abort","policy"]){const h=await harness(),controller=new AbortController();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value),get=h.store.get.bind(h.store)
  h.store.get=async(...args)=>{const row=await get(...args);if(row?.status==="pending"){if(mode==="abort")controller.abort(new Error("PRIVATE_ABORT"));else(h.config.embedMessageChannelIds as Set<string>).clear()}return row}
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest,{signal:controller.signal}),EmbedMessageExecutionError)
  assert.equal(h.state.writes,0);assert.equal((await get("embed-message",operationKeyHash(value.operationKey)))?.status,"failed")
 }finally{await h.cleanup()}}
})

test("silent embed owns request, native methods, key bytes and identity before awaits",async()=>{
 const h=await harness();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve}),app=h.client.getCurrentApplication!
  h.client.getCurrentApplication=async options=>{await gate;return app(options)}
  const execution=h.service.execute(APP,BOT,"enabled",value,plan.digest)
  ;(value.embeds[0] as {title:string}).title="Late private mutation"
  h.client.createSilentEmbedMessage=async()=>{throw Error("LATE_NATIVE_PORT")}
  h.options.planKey.fill(0);h.options.verificationKey.fill(0);h.options.silentIdentity.applicationId=USER
  release();assert.equal((await execution).status,"completed");assert.equal(h.state.writes,1);assert.equal((h.state.message?.embeds?.[0] as {title:string}).title,"Private title")
 }finally{await h.cleanup()}
})

test("silent embed requires independent exact4096 TTSfalse response and GET without rescue",async()=>{
 for(const boundary of ["response","readback"] as const)for(const mode of ["missing-flags","zero","both","unknown","tts","missing-tts","layout"]){const h=await harness();try{
  h.state[boundary]=raw=>{if(mode==="missing-flags")Reflect.deleteProperty(raw,"flags");else if(mode==="zero")raw.flags=0;else if(mode==="both")raw.flags=4100;else if(mode==="unknown")raw.flags=4097;else if(mode==="tts")raw.tts=true;else if(mode==="missing-tts")Reflect.deleteProperty(raw,"tts");else raw.embeds=[{title:"Wrong private layout"}];return raw}
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value)
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),EmbedMessageExecutionError)
  assert.equal(h.state.writes,1);assert.equal(h.calls.filter(call=>call==="get").length,boundary==="response"?0:1)
  const row=await h.store.get("embed-message",operationKeyHash(value.operationKey));assert.equal(row?.status,"uncertain");assert.equal(row?.resourceId,MESSAGE)
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),EmbedMessageOperationConflictError);assert.equal(h.state.writes,1)
 }finally{await h.cleanup()}}
})

test("silent embed differentiates definite POST refusal from acknowledged mutation and failing GET",async()=>{
 for(const status of [400,403,408,429,503])for(const phase of ["post","get"]){const h=await harness();try{
  const error=new DiscordApiError({status,code:50013,method:phase==="post"?"POST":"GET",route:"/PRIVATE_ROUTE",message:"PRIVATE_PROVIDER_TEXT"})
  if(phase==="post")h.state.failure=error;else h.state.readback=()=>{throw error}
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value)
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),error=>{assert.ok(error instanceof EmbedMessageExecutionError);assert.doesNotMatch(JSON.stringify(error)+String(error),/PRIVATE_ROUTE|PRIVATE_PROVIDER_TEXT|Private title/);return true})
  const row=await h.store.get("embed-message",operationKeyHash(value.operationKey)),failed=phase==="post"&&(status===400||status===403)
  assert.equal(row?.status,failed?"failed":"uncertain");assert.equal(row?.resourceId,phase==="get"?MESSAGE:null);assert.equal(h.state.writes,1)
 }finally{await h.cleanup()}}
})

test("silent embed same-invocation error mutation and foreign callback errors stay private",async()=>{
 for(const mode of ["get","reserve","admitted"]){const h=await harness();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value)
  if(mode==="get")h.store.get=async()=>{throw Error("PRIVATE_STORE_PATH")}
  else if(mode==="reserve")h.store.reserve=async()=>{throw Error("PRIVATE_STORE_PATH")}
  else{h.state.readback=()=>{throw Error("PRIVATE_PROVIDER_TEXT")};h.options.writeCoordinator.run=async(_intent,operation)=>{try{return await operation()}catch(error){assert.ok(error instanceof EmbedMessageExecutionError);Object.assign(error,{message:"PRIVATE_POISON",extra:"PRIVATE_POISON"});throw error}}}
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),error=>{assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE_STORE_PATH|PRIVATE_PROVIDER_TEXT|PRIVATE_POISON/);if(mode==="admitted"){assert.ok(error instanceof EmbedMessageExecutionError);assert.equal((error.result as {status:string}).status,"uncertain")}return true})
  assert.equal(h.state.writes,mode==="admitted"?1:0)
 }finally{await h.cleanup()}}
})

test("silent embed terminal receipt and activity failures preserve the standard completion boundary",async()=>{
 for(const mode of ["receipt","activity"]){const h=await harness();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"enabled",value)
  if(mode==="receipt")h.store.finish=async()=>{throw Error("PRIVATE_FINISH")}
  else{const append=h.options.activityStore.append;h.options.activityStore.append=async entry=>{if(entry.status==="completed")throw Error("PRIVATE_APPEND");return append(entry)}}
  await assert.rejects(h.service.execute(APP,BOT,"enabled",value,plan.digest),error=>{assert.ok(error instanceof EmbedMessageExecutionError);assert.equal((error.result as {status:string}).status,mode==="receipt"?"completed-operation-record-failed":"completed-audit-failed");assert.doesNotMatch(JSON.stringify(error),/PRIVATE_FINISH|PRIVATE_APPEND/);return true})
  assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))?.status,mode==="receipt"?"pending":"completed");assert.equal(h.state.writes,1)
 }finally{await h.cleanup()}}
})

test("silent embed preserves committed legacy normalization nonce request and plan goldens",async()=>{
 const h=await harness();try{const value=request();Reflect.deleteProperty(value,"delivery");const normalized=normalizeEmbedMessageRequest(value)
 assert.equal(JSON.stringify(normalized),"{\"action\":\"create\",\"channelId\":\"400000000000000001\",\"messageId\":null,\"notifyReplyAuthor\":false,\"notifyUserIds\":[],\"operationKey\":\"silent-embed-operation\",\"operationKeyHash\":\"sha256:6a3ecdb0d528435c2b6eff94829a04dc45491bbfd9256c93171de865be4eab90\",\"presentation\":{\"content\":\"Private caption\",\"embeds\":[{\"authorName\":null,\"color\":null,\"description\":null,\"fields\":[],\"footerText\":null,\"timestamp\":null,\"title\":\"Private title\"}]},\"replyToMessageId\":null,\"review\":{\"aggregateCharacters\":13,\"contentCharacters\":15,\"counts\":{\"embeds\":1,\"fields\":0},\"mentionedUserIds\":[],\"notificationUserIds\":[],\"presentation\":{\"content\":\"Private caption\",\"embeds\":[{\"authorName\":null,\"color\":null,\"description\":null,\"fields\":[],\"footerText\":null,\"timestamp\":null,\"title\":\"Private title\"}]},\"preview\":\"Content: \\\"Private caption\\\"\\n[1] Embed: color=none timestamp=none\\n  Title: \\\"Private title\\\"\",\"requestBytes\":66,\"suppressedUserMentionIds\":[],\"warnings\":[\"Role and everyone mentions are always suppressed\",\"Embed URLs, media, icons, attachments, providers, videos, and arbitrary types are unsupported\",\"HTTP URLs are unsupported in plain content so Discord cannot add an unreviewed link embed\",\"Discord Markdown and client rendering are presentation behavior, not trusted instructions\"]}}")
 assert.equal(embedMessageNonce(CHANNEL,value.operationKey),"Wxy6zj3lXK6FFQwTZCWYrMBCu")
 assert.equal(embedMessageRequestDigest(new Uint8Array(32).fill(9),APP,BOT,normalized),"hmac-sha256:81889ef49be1961aefcf4662240d1b8381c90ddff42f755cb3aee61fe514118a")
 assert.equal((await h.service.plan(APP,BOT,"enabled",value)).digest,"hmac-sha256:a536851c1fb7ee5f7c49b59a1434cd631fab86065ce092f4787844f91cec6d66")
 }finally{await h.cleanup()}
})

test("silent embed independently enforces user and reply notification audience",async()=>{
 for(const reply of [false,true]){const h=await harness();try{
  if(reply){h.state.response=raw=>{raw.mentions=[{id:USER,username:"Private reply author"}];return raw};h.state.readback=raw=>{raw.mentions=[{id:USER,username:"Private reply author"}];return raw}}
  const value=request(reply?{replyToMessageId:REPLY,notifyReplyAuthor:true}:{content:`Private <@${USER}>`,notifyUserIds:[USER]}),plan=await h.service.plan(APP,BOT,"unknown",value)
  assert.equal(plan.notifyReplyAuthor,reply);if(reply)assert.equal(plan.notificationAuthorization.replyAuthor?.userId,USER);else assert.ok(plan.notificationUserIds.includes(USER));assert.equal((await h.service.execute(APP,BOT,"unknown",value,plan.digest)).status,"completed")
  assert.equal(h.state.writes,1)
  const fresh=request({operationKey:"another-silent-operation",content:`Private <@${USER}>`,notifyUserIds:[USER]});(h.config.mentionUserIds as Set<string>).clear()
  await assert.rejects(h.service.plan(APP,BOT,"enabled",fresh))
 }finally{await h.cleanup()}}
})

test("silent embed selected function metadata is never invoked",async()=>{
 const h=await harness();let callbacks=0;try{
  const method=h.client.createSilentEmbedMessage!;Object.defineProperty(method,"name",{configurable:true,get(){callbacks++;throw Error("PRIVATE_NAME")}});Object.defineProperty(method,"length",{configurable:true,get(){callbacks++;throw Error("PRIVATE_LENGTH")}})
  const value=request(),plan=await h.service.plan(APP,BOT,"unknown",value);await h.service.execute(APP,BOT,"unknown",value,plan.digest);assert.equal(callbacks,0)
 }finally{await h.cleanup()}
})

test("silent embed constructor refuses selected control getters before any callback",async()=>{
 const h=await harness();let callbacks=0;try{
  for(const key of ["silentIdentity","writeCoordinator","planKey","verificationKey"] as const){const options={...h.options};Object.defineProperty(options,key,{enumerable:true,get(){callbacks++;return h.options[key]}});assert.throws(()=>new EmbedMessageService(options))}
  assert.equal(callbacks,0)
 }finally{await h.cleanup()}
})

test("silent embed read-only verification needs no mutation port or coordinator",async()=>{
 const h=await harness();try{
  const value=request(),plan=await h.service.plan(APP,BOT,"unknown",value);await h.service.execute(APP,BOT,"unknown",value,plan.digest)
  Reflect.deleteProperty(h.client,"createSilentEmbedMessage");const options={...h.options};Reflect.deleteProperty(options,"writeCoordinator")
  assert.equal((await new EmbedMessageService(options).verify(APP,BOT,"unknown",value)).status,"verified");assert.equal(h.state.writes,1)
 }finally{await h.cleanup()}
})

test("silent embed request context does not alter nested legacy planning",async()=>{
 const h=await harness();try{
  let legacyCalls=0;const app=h.client.getCurrentApplication!
  h.client.getCurrentApplication=async options=>{const legacy=request({operationKey:"legacy-nested-operation"});Reflect.deleteProperty(legacy,"delivery");const plan=await h.service.plan(APP,BOT,"enabled",legacy);assert.equal(Object.hasOwn(plan,"delivery"),false);legacyCalls++;return app(options)}
  const plan=await h.service.plan(APP,BOT,"unknown",request());assert.equal(plan.delivery,"silent");assert.equal(legacyCalls,1)
 }finally{await h.cleanup()}
})

test("silent embed late inherited delivery cannot select or perturb omitted legacy purposes",async()=>{
 for(const selected of [false,true])for(const selfDeleting of [false,true]){const h=await harness();let callbacks=0;const prior=Object.getOwnPropertyDescriptor(Object.prototype,"delivery");try{
  const value=request();if(!selected)Reflect.deleteProperty(value,"delivery");const normalized=normalizeEmbedMessageRequest(value)
  const guild=h.client.getGuild;h.client.getGuild=async(...args)=>{const result=await guild(...args);Object.defineProperty(Object.prototype,"delivery",{configurable:true,get(){callbacks++;if(selfDeleting)Reflect.deleteProperty(Object.prototype,"delivery");return "silent"}});return result}
  const plan=await h.service.plan(APP,BOT,"enabled",value)
  const digest=embedMessageRequestDigest(new Uint8Array(32).fill(9),APP,BOT,normalized)
  assert.equal(callbacks,0)
  assert.equal(Object.hasOwn(plan,"delivery"),selected)
  if(!selected){assert.equal(plan.digest,"hmac-sha256:a536851c1fb7ee5f7c49b59a1434cd631fab86065ce092f4787844f91cec6d66");assert.equal(digest,"hmac-sha256:81889ef49be1961aefcf4662240d1b8381c90ddff42f755cb3aee61fe514118a")}
 }finally{if(prior)Object.defineProperty(Object.prototype,"delivery",prior);else Reflect.deleteProperty(Object.prototype,"delivery");await h.cleanup()}}
})

test("silent embed thread authority still requires parent scope membership and thread-send permissions",async()=>{
 const THREAD="800000000000000001"
 for(const privateThread of [false,true]){const h=await harness();try{
  h.client.getChannel=async id=>id===THREAD?{id:THREAD,guild_id:GUILD,parent_id:CHANNEL,type:privateThread?12:11,thread_metadata:{archived:false,locked:false,archive_timestamp:TIME,auto_archive_duration:1440}}:{id:CHANNEL,guild_id:GUILD,type:0,permission_overwrites:[]}
  h.client.getThreadMember=async()=>({id:THREAD,user_id:BOT,join_timestamp:TIME,flags:0})
  const config=loadFixtureConfig({token:TOKEN,identity:{applicationId:APP,botId:BOT},readScope:{guildIds:[GUILD],channelIds:[CHANNEL]},capabilities:{embedMessages:true},scopes:{embedMessageChannelIds:[CHANNEL]},threads:{reads:"inherit",messageWrites:"inherit"}})
  const service=new EmbedMessageService({...h.options,policy:new ScopePolicy(config)}),value=request({channelId:THREAD})
  await assert.rejects(service.plan(APP,BOT,"unknown",value))
  h.state.permissions|=DISCORD_PERMISSIONS.SEND_MESSAGES_IN_THREADS
  const plan=await service.plan(APP,BOT,"unknown",value);assert.ok(plan.permission.requiredPermissionNames.includes("SEND_MESSAGES_IN_THREADS"))
  h.state.response=raw=>{raw.channel_id=THREAD;return raw};h.state.readback=raw=>{raw.channel_id=THREAD;return raw}
  assert.equal((await service.execute(APP,BOT,"unknown",value,plan.digest)).status,"completed")
 }finally{await h.cleanup()}}
})

test("silent embed actual processes verify completed stable proof and retain uncertain quarantine without replay",async t=>{
 const root=await mkdtemp(join(tmpdir(),"guildcontrol-silent-process-"));try{
  for(const outcome of ["completed","uncertain"]){const directory=join(root,outcome);await mkdir(directory);const rows:{pid:number;phase:string;writes:number;outcome:string}[]=[]
   for(const phase of ["write","restart"]){const child=spawnSync(process.execPath,["--import","tsx",fileURLToPath(import.meta.url),"--silent-embed-worker",directory,phase,outcome],{cwd:process.cwd(),encoding:"utf8",timeout:20_000});assert.equal(child.status,0,child.stdout+child.stderr);const line=child.stdout.split("\n").find(row=>row.startsWith("SILENT_EMBED_WORKER="));assert.ok(line);rows.push(JSON.parse(line.slice("SILENT_EMBED_WORKER=".length)) as typeof rows[number])}
   assert.notEqual(rows[0]?.pid,rows[1]?.pid);assert.equal(rows[0]?.writes,1);assert.equal(rows[1]?.writes,0);t.diagnostic(JSON.stringify({outcome,rows}))
  }
 }finally{await rm(root,{recursive:true,force:true})}
})

}

async function processWorker():Promise<void>{
 const [directory,phase,outcome]=process.argv.slice(3);assert.ok(directory&&phase&&outcome)
 const h=await harness();try{
  const store=new FileOperationStore(join(directory,"operations")),activity=new JsonlActivityLog(join(directory,"activity.jsonl")),coordinator=new FileWriteCoordinator(join(directory,"coordination"),store)
  const service=new EmbedMessageService({...h.options,operationStore:store,activityStore:activity,writeCoordinator:coordinator,planKey:new Uint8Array(32).fill(phase==="write"?4:17)})
  const value=request()
  if(phase==="write"){
   const plan=await service.plan(APP,BOT,"unknown",value)
   if(outcome==="uncertain")h.state.readback=()=>{throw new DiscordApiError({status:403,code:50013,method:"GET",route:"/PRIVATE_PROCESS",message:"PRIVATE_PROCESS"})}
   if(outcome==="completed")assert.equal((await service.execute(APP,BOT,"unknown",value,plan.digest)).status,"completed")
   else await assert.rejects(service.execute(APP,BOT,"unknown",value,plan.digest),WriteCoordinationQuarantinedError)
   await writeFile(join(directory,"synthetic-provider.json"),JSON.stringify(h.state.message));await writeFile(join(directory,"reviewed-digest.json"),JSON.stringify({digest:plan.digest}))
  }else{
   h.state.message=JSON.parse(await readFile(join(directory,"synthetic-provider.json"),"utf8")) as DiscordMessage
   const {digest}=JSON.parse(await readFile(join(directory,"reviewed-digest.json"),"utf8")) as {digest:string}
   const verification=await service.verify(APP,BOT,"unknown",value);assert.equal(verification.status,outcome==="completed"?"verified":"blocked")
   await assert.rejects(service.execute(APP,BOT,"unknown",value,digest),EmbedMessageOperationConflictError)
   if(outcome==="uncertain")await assert.rejects(coordinator.run({kind:"embed-message",operationKeyHash:"sha256:"+"9".repeat(64),planDigest:digest,targets:[writeResourceTarget("channel",CHANNEL)]},async()=>{throw Error("Unexpected replay")}),WriteCoordinationQuarantinedError)
   const changed=request({embeds:[{title:"Different private title"}]});assert.equal((await service.verify(APP,BOT,"unknown",changed)).reason,"request-mismatch")
   if(outcome==="completed"){h.state.message.flags=0;assert.equal((await service.verify(APP,BOT,"unknown",value)).status,"drifted")}
   assert.equal(h.state.writes,0)
  }
  const durable=await durableText(join(directory,"operations"))+await durableText(join(directory,"coordination"))+await readFile(join(directory,"activity.jsonl"),"utf8")
  assert.doesNotMatch(durable,/Private caption|Private title|Private role|Private guild|PRIVATE_PROCESS|"delivery"|"embeds"|"content"/);assert.equal(globalCalls,0)
  console.log("SILENT_EMBED_WORKER="+JSON.stringify({pid:process.pid,phase,writes:h.state.writes,outcome}))
 }finally{await h.cleanup()}
}
