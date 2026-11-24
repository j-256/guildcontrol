import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import test, { before, after } from "node:test"
import { JsonlActivityLog, type ActivityEntry, type ActivityStore } from "../src/activity-log.js"
import { embedMessageVerificationKey } from "../src/embed-message-service.js"
const rich = await import("../src/guild-rich-embed-message-service.js").catch(()=>null) as typeof import("../src/guild-rich-embed-message-service.js") | null
import type { GuildRichEmbedMessageRequest, GuildRichEmbedMessageServiceClient } from "../src/guild-rich-embed-message-service.js"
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
function request(overrides:Record<string,unknown>={}):GuildRichEmbedMessageRequest{return {action:"create",embedFormat:"rich",channelId:CHANNEL,content:"Private caption",embeds:[{title:"Private title",imageUrl:"https://rich.example.test/private-image",footerText:"Private footer",footerIconUrl:"http://footer.example.test/private-icon"}],operationKey:"guild-rich-operation",...overrides} as unknown as GuildRichEmbedMessageRequest}
async function durableText(path:string):Promise<string>{const parts:string[]=[];for(const row of await readdir(path,{withFileTypes:true}))parts.push(row.isDirectory()?await durableText(join(path,row.name)):await readFile(join(path,row.name),"utf8"));return parts.join("\n")}
async function harness(){
 assert.equal(typeof rich?.GuildRichEmbedMessageService,"function","dedicated rich backend must exist")
 const root=await mkdtemp(join(tmpdir(),"guildcontrol-silent-")),store=new FileOperationStore(join(root,"operations")),entries:ActivityEntry[]=[],calls:string[]=[]
 const config=loadFixtureConfig({token:TOKEN,identity:{applicationId:APP,botId:BOT},readScope:{guildIds:[GUILD],channelIds:[CHANNEL]},capabilities:{embedMessages:true},scopes:{embedMessageChannelIds:[CHANNEL],mentionUserIds:[USER],embedMessageOrigins:["http://footer.example.test","https://rich.example.test"]},notifications:{userMentions:"allowlist"}})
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
  async getGuildRichEmbedMessage(_channel:string,id:string){calls.push("get");if(id===REPLY)return {id:REPLY,channel_id:CHANNEL,guild_id:GUILD,author:{id:USER,bot:false},content:"Private reply",type:0,timestamp:TIME};assert.ok(state.message);const raw=structuredClone(state.message);return state.readback?state.readback(raw):raw},
  async createGuildRichEmbedMessage(_channel:string,input:{embeds:unknown[];content?:string;nonce:string;reply?:{messageId:string};delivery:"ordinary"|"silent";allowedMentions:{users?:string[];replied_user:boolean}}){calls.push("post");state.writes++;if(state.failure)throw state.failure;state.message={id:MESSAGE,channel_id:CHANNEL,guild_id:GUILD,author:{id:BOT,bot:true,username:"Private bot"},content:input.content??"",embeds:structuredClone(input.embeds),attachments:[],components:[],sticker_items:[],mentions:(input.allowedMentions.users??[]).map(id=>({id,username:"Private user"})),mention_roles:[],mention_everyone:false,flags:input.delivery==="silent"?4096:0,tts:false,pinned:false,type:input.reply?19:0,timestamp:TIME,edited_timestamp:null,nonce:input.nonce,...(input.reply?{message_reference:{message_id:input.reply.messageId,channel_id:CHANNEL,guild_id:GUILD,type:0}}:{})};const raw=structuredClone(state.message);return state.response?state.response(raw):raw},
  async editGuildRichEmbedMessage(_channel:string,_id:string,input:{content:string;embeds:unknown[];allowedMentions:{users?:string[]}}){state.writes++;assert.ok(state.message);state.message={...state.message,content:input.content,embeds:structuredClone(input.embeds),mentions:(input.allowedMentions.users??[]).map(id=>({id,username:"Private member"})),edited_timestamp:TIME};const raw=structuredClone(state.message);return state.response?state.response(raw):raw},
  async getMessage(){throw Error("Unselected legacy GET")},async createEmbedMessage(){throw Error("Unselected legacy POST")},async editEmbedMessage(){throw Error("Unselected edit")},
 } as unknown as GuildRichEmbedMessageServiceClient
 const options={activityStore:activity,client,operationStore:store,policy:new ScopePolicy(config),limiter:new InteractionLimiter({maxWritesPerMinute:100,minWriteIntervalMs:0}),clock:()=>new Date(TIME),planKey:new Uint8Array(32).fill(4),verificationKey:embedMessageVerificationKey(TOKEN),identity:{applicationId:APP,botId:BOT},writeCoordinator:{async run<T>(_intent:unknown,operation:()=>Promise<T>){state.coordinates++;return operation()}}}
 return {root,store,entries,calls,state,client,config,options,service:new rich!.GuildRichEmbedMessageService(options),async cleanup(){await rm(root,{recursive:true,force:true})}}
}


function normalize(value:GuildRichEmbedMessageRequest){assert.equal(typeof rich?.normalizeGuildRichEmbedMessageRequest,"function","rich normalization must be implemented");return rich!.normalizeGuildRichEmbedMessageRequest(value)}
function edit(overrides:Record<string,unknown>={}):GuildRichEmbedMessageRequest{const value=request({action:"edit",messageId:MESSAGE,...overrides});delete value.content;return value}
function beforeMessage(embeds:unknown[]=[]):DiscordMessage{return {id:MESSAGE,channel_id:CHANNEL,guild_id:GUILD,author:{id:BOT,bot:true,username:"Private bot"},type:0,timestamp:TIME,edited_timestamp:null,content:"Before caption",embeds,attachments:[],components:[],flags:0,tts:false,pinned:false,mentions:[],mention_roles:[],mention_everyone:false}}
if(process.argv[2]==="--guild-rich-worker"){await processWorker()}else{
test("guild rich normalization distinguishes preserve explicit empty and selected format",()=>{
 const created=normalize(request());assert.equal(created.embedFormat,"rich");assert.equal(created.contentMode,"replace");assert.equal(Object.hasOwn(created,"delivery"),false)
 const preserveRequest=request({action:"edit",messageId:MESSAGE});delete preserveRequest.content;const preserved=normalize(preserveRequest);assert.equal(preserved.contentMode,"preserve")
 const cleared=normalize(request({action:"edit",messageId:MESSAGE,content:""}));assert.equal(cleared.content,"");assert.equal(cleared.contentMode,"replace")
 for(const value of [request({embedFormat:undefined}),request({delivery:"ordinary"}),request({action:"edit",messageId:MESSAGE,delivery:"silent"}),request({embeds:[{footerIconUrl:"https://rich.example.test/icon"}]})])assert.throws(()=>normalize(value))
})
test("guild rich create ordinary and silent require exact response plus independent readback",async()=>{
 for(const delivery of [undefined,"silent"]){const h=await harness();try{const value=delivery?request({delivery}):request();const plan=await h.service.plan(APP,BOT,value);assert.equal(plan.embedFormat,"rich");assert.equal(plan.delivery,delivery);assert.equal((await h.service.execute(APP,BOT,value,plan.digest)).status,"completed");assert.equal(h.state.writes,1);assert.equal((await h.service.verify(APP,BOT,value)).status,"verified")}finally{await h.cleanup()}}
})
test("rich edits preserve replace and clear exact caption and can start plain static or rich",async()=>{
 for(const starting of [[],[{title:"Static title",type:"rich"}],[{title:"Rich before",url:"https://rich.example.test/before",footer:{text:"Old footer",icon_url:"http://footer.example.test/old"}}]])for(const caption of [undefined,"", "  replacement  "]){const h=await harness();try{h.state.message=beforeMessage(starting);const value=caption===undefined?edit():request({action:"edit",messageId:MESSAGE,content:caption});const plan=await h.service.plan(APP,BOT,value);assert.equal(plan.target.presentation.content,caption===undefined?"Before caption":caption||null);assert.equal((await h.service.execute(APP,BOT,value,plan.digest)).status,"completed");assert.equal(h.state.message.content,caption??"Before caption");assert.equal((await h.service.verify(APP,BOT,value)).status,"verified");assert.equal(h.state.writes,1)}finally{await h.cleanup()}}
})
test("rich edit genuine no-op emits no receipt activity coordination or mutation",async()=>{
 const h=await harness();try{const created=request(),p=await h.service.plan(APP,BOT,created);await h.service.execute(APP,BOT,created,p.digest);h.entries.length=0;h.state.coordinates=0;h.state.writes=0;const value=edit({operationKey:"noop-rich-operation"});const plan=await h.service.plan(APP,BOT,value);assert.equal(plan.status,"already-current");assert.equal(plan.writeRequired,false);const result=await h.service.execute(APP,BOT,value,plan.digest);assert.equal(result.status,"already-current");assert.equal(result.activityId,null);assert.equal(h.state.writes,0);assert.equal(h.state.coordinates,0);assert.equal(h.entries.length,0);assert.equal(await h.store.get("embed-message",operationKeyHash("noop-rich-operation")),undefined)}finally{await h.cleanup()}
})
test("rich captions and all retained destinations require explicit safe authority",async()=>{
 const h=await harness();try{
  for(const value of [request({content:"https://private.example.test"}),request({content:"bad\u0001text"}),request({content:"@everyone"}),request({embeds:[{title:"Denied",footerText:"footer",footerIconUrl:"https://unscoped.example.test/icon"}]})]){await assert.rejects(async()=>h.service.plan(APP,BOT,value));assert.equal(h.state.writes,0)}
  h.state.message=beforeMessage([{title:"Old",url:"https://unscoped.example.test/private"}]);await assert.rejects(h.service.plan(APP,BOT,edit()))
  h.state.message=beforeMessage();h.state.message.content="https://rich.example.test/caption";await assert.rejects(h.service.plan(APP,BOT,edit()))
 }finally{await h.cleanup()}
})
test("rich fresh configured identities intent complete permission and scope precede mutation",async()=>{
 for(const mutate of [(h:Awaited<ReturnType<typeof harness>>)=>{h.state.applicationId=USER},(h:Awaited<ReturnType<typeof harness>>)=>{h.state.botId=USER},(h:Awaited<ReturnType<typeof harness>>)=>{h.state.flags=0},(h:Awaited<ReturnType<typeof harness>>)=>{h.state.permissions=DISCORD_PERMISSIONS.VIEW_CHANNEL},(h:Awaited<ReturnType<typeof harness>>)=>{(h.config.embedMessageChannelIds as Set<string>).clear()}]){const h=await harness();try{mutate(h);await assert.rejects(h.service.plan(APP,BOT,request()));assert.equal(h.state.writes,0);assert.equal(h.entries.length,0)}finally{await h.cleanup()}}
 const h=await harness();try{await assert.rejects(async()=>h.service.plan(USER,BOT,request()));assert.equal(h.calls.length,0)}finally{await h.cleanup()}
})
test("rich notifications and reply authorization remain independently exact",async()=>{
 const h=await harness();try{const value=request({content:`Hello <@${USER}>`,notifyUserIds:[USER],replyToMessageId:REPLY,notifyReplyAuthor:true});const plan=await h.service.plan(APP,BOT,value);assert.deepEqual(plan.notificationUserIds,[USER]);assert.equal(plan.reply?.authorId,USER);await h.service.execute(APP,BOT,value,plan.digest);assert.deepEqual(h.state.message!.mentions!.map(row=>row.id),[USER]);assert.equal((await h.service.verify(APP,BOT,value)).status,"verified")}finally{await h.cleanup()}
 const denied=await harness();try{await assert.rejects(denied.service.plan(APP,BOT,request({notifyUserIds:[USER]})));await assert.rejects(async()=>denied.service.plan(APP,BOT,request({notifyReplyAuthor:true})));assert.equal(denied.state.writes,0)}finally{await denied.cleanup()}
})
test("rich mutation response is independently mandatory and valid provider enrichment may differ",async()=>{
 for(const corrupt of [(raw:DiscordMessage)=>({...raw,flags:4}),(raw:DiscordMessage)=>({...raw,tts:true}),(raw:DiscordMessage)=>({...raw,embeds:[{title:"Wrong"}]}),(raw:DiscordMessage)=>{delete raw.tts;return raw}]){const h=await harness();try{const value=request(),p=await h.service.plan(APP,BOT,value);h.state.response=corrupt;await assert.rejects(h.service.execute(APP,BOT,value,p.digest),(error:unknown)=>error instanceof EmbedMessageExecutionError&&(error.result as {status:string}).status==="uncertain");assert.equal(h.state.writes,1);assert.equal(h.calls.filter(x=>x==="get").length,0);assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))!.status,"uncertain")}finally{await h.cleanup()}}
 const h=await harness();try{h.state.response=raw=>({...raw,embeds:raw.embeds!.map(value=>{const row=value as Record<string,unknown>;return {...row,type:"rich",image:{...row.image as object,proxy_url:"https://cdn.example.test/mutation",width:100,height:200}}})});h.state.readback=raw=>({...raw,embeds:raw.embeds!.map(value=>{const row=value as Record<string,unknown>;return {...row,type:"rich",image:{...row.image as object,proxy_url:"https://cdn.example.test/readback",width:101,height:201}}})});const value=request(),p=await h.service.plan(APP,BOT,value);assert.equal((await h.service.execute(APP,BOT,value,p.digest)).status,"completed")}finally{await h.cleanup()}
})
test("rich definite mutation refusal and post-ack readback refusal have distinct certainty",async()=>{
 for(const phase of ["mutation","readback"]){const h=await harness();try{const value=request(),p=await h.service.plan(APP,BOT,value),denied=new DiscordApiError({status:403,method:"PATCH",route:"/private/route",message:"PRIVATE_PROVIDER_TEXT",code:50013});if(phase==="mutation")h.state.failure=denied;else h.state.readback=()=>{throw denied};await assert.rejects(h.service.execute(APP,BOT,value,p.digest),(error:unknown)=>{assert.ok(error instanceof EmbedMessageExecutionError);assert.equal((error.result as {status:string}).status,phase==="mutation"?"failed":"uncertain");assert.equal(JSON.stringify(error).includes("PRIVATE_PROVIDER_TEXT"),false);return true});const receipt=await h.store.get("embed-message",operationKeyHash(value.operationKey));assert.equal(receipt!.status,phase==="mutation"?"failed":"uncertain");assert.equal(receipt!.resourceId,phase==="mutation"?null:MESSAGE);assert.equal(h.state.writes,1)}finally{await h.cleanup()}}
})
test("rich before-state complete witness prevents private metadata drift after pending",async()=>{
 const h=await harness();try{h.state.message=beforeMessage([{title:"Before"}]);const value=edit(),p=await h.service.plan(APP,BOT,value),append=h.options.activityStore.append;h.options.activityStore.append=async entry=>{await append(entry);if(entry.status==="pending")h.state.message!.author.username="PRIVATE_CHANGED_PROFILE"};await assert.rejects(h.service.execute(APP,BOT,value,p.digest),EmbedMessageExecutionError);assert.equal(h.state.writes,0);assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))!.status,"failed")}finally{await h.cleanup()}
})
test("rich LAST ownership mismatch is sticky and does not terminally settle foreign pending",async()=>{
 const h=await harness();try{const value=request(),p=await h.service.plan(APP,BOT,value),get=h.store.get.bind(h.store);let reads=0;h.store.get=async(kind,key)=>{const row=await get(kind,key);if(row?.status==="pending"&&++reads===1)return {...row,timestamp:"2026-11-24T00:00:01.000Z"};return row};await assert.rejects(h.service.execute(APP,BOT,value,p.digest),(error:unknown)=>error instanceof EmbedMessageExecutionError&&(error.result as {status:string}).status==="uncertain");assert.equal(h.state.writes,0);assert.equal((await get("embed-message",operationKeyHash(value.operationKey)))!.status,"pending");assert.deepEqual(h.entries.map(row=>row.status),["pending"])}finally{await h.cleanup()}
})
test("rich local origin and notification policy are rechecked synchronously after LAST await",async()=>{
 const h=await harness();try{const value=request(),p=await h.service.plan(APP,BOT,value),get=h.store.get.bind(h.store);h.store.get=async(kind,key)=>{const row=await get(kind,key);if(row?.status==="pending")(h.config.embedMessageOrigins as Set<string>).clear();return row};await assert.rejects(h.service.execute(APP,BOT,value,p.digest),EmbedMessageExecutionError);assert.equal(h.state.writes,0)}finally{await h.cleanup()}
})
test("rich caller requests options selected methods and native keys are captured before await",async()=>{
 const h=await harness();try{let callbacks=0;const original=h.client.getCurrentApplication,requestValue=request(),signal=new AbortController();h.client.getCurrentApplication=async()=>{requestValue.content="MUTATED";h.client.createGuildRichEmbedMessage=async()=>{throw Error("MUTATED_PORT")};return original()};Object.defineProperty(h.client.createGuildRichEmbedMessage,"length",{get(){callbacks++;return 1}});Object.defineProperty(h.client.createGuildRichEmbedMessage,"name",{get(){callbacks++;return "PRIVATE_NAME"}});const p=await h.service.plan(APP,BOT,request());const fresh=await harness();try{const value=request(),plan=await fresh.service.plan(APP,BOT,value),method=fresh.client.getCurrentApplication;fresh.client.getCurrentApplication=async()=>{value.content="MUTATED";fresh.client.createGuildRichEmbedMessage=async()=>{throw Error("BAD")};return method()};await fresh.service.execute(APP,BOT,value,plan.digest);assert.equal(fresh.state.message!.content,"Private caption");assert.equal(callbacks,0)}finally{await fresh.cleanup()};assert.ok(p.digest);signal.abort()}finally{await h.cleanup()}
})
test("rich selectors hostile data digest and options refuse without callbacks or IO",async()=>{
 const h=await harness();try{let callbacks=0;const getter=()=>{callbacks++;return "rich"};for(const raw of [Object.defineProperty(request(),"embedFormat",{get:getter}),new Proxy(request(),{get(){callbacks++;return undefined}}),Object.assign(Object.create({embedFormat:"rich"}),{action:"create"})])await assert.rejects(async()=>h.service.plan(APP,BOT,raw));const value=request(),p=await h.service.plan(APP,BOT,value);h.calls.length=0;await assert.rejects(async()=>h.service.execute(APP,BOT,value,{toString(){callbacks++;return p.digest}} as unknown as string));await assert.rejects(async()=>h.service.plan(APP,BOT,value,Object.defineProperty({},"signal",{get(){callbacks++;return undefined}})));assert.equal(callbacks,0);assert.equal(h.calls.length,0)}finally{await h.cleanup()}
})
test("rich safe errors do not expose port journal or mutated admitted failure values",async()=>{
 const h=await harness();try{const value=request();h.store.get=async()=>{throw Error("PRIVATE_STORE_PATH https://private.example.test")};await assert.rejects(h.service.plan(APP,BOT,value),(error:unknown)=>{assert.equal(String(error).includes("PRIVATE_STORE_PATH"),false);return true});assert.equal(h.calls.length,0)}finally{await h.cleanup()}
 const x=await harness();try{const value=request(),p=await x.service.plan(APP,BOT,value);x.state.failure=Error("PRIVATE_PROVIDER");x.options.writeCoordinator.run=async(_intent,operation)=>{try{return await operation()}catch(error){if(error&&typeof error==="object"){Object.assign(error,{message:"PRIVATE_POISON",extra:"PRIVATE_POISON"});if(error instanceof EmbedMessageExecutionError)Object.assign(error.result as object,{extra:"PRIVATE_POISON"})}throw error}};await assert.rejects(x.service.execute(APP,BOT,value,p.digest),(error:unknown)=>{assert.equal(String(error).includes("PRIVATE_POISON"),false);assert.equal(JSON.stringify(error).includes("PRIVATE_POISON"),false);return true})}finally{await x.cleanup()}
})
test("rich completed receipt is durable before failed terminal activity and spent key never replays",async()=>{
 const h=await harness();try{const value=request(),p=await h.service.plan(APP,BOT,value),append=h.options.activityStore.append;h.options.activityStore.append=async entry=>{if(entry.status==="completed")throw Error("PRIVATE_ACTIVITY_PATH");await append(entry)};await assert.rejects(h.service.execute(APP,BOT,value,p.digest),(error:unknown)=>error instanceof EmbedMessageExecutionError&&(error.result as {status:string}).status==="completed-audit-failed");assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))!.status,"completed");assert.equal((await h.service.verify(APP,BOT,value)).status,"verified");await assert.rejects(h.service.execute(APP,BOT,value,p.digest),EmbedMessageOperationConflictError);assert.equal(h.state.writes,1);const text=await durableText(h.root);for(const secret of ["Private caption","private-image","private-icon","Private title","Private guild",TOKEN,value.operationKey])assert.equal(text.includes(secret),false)}finally{await h.cleanup()}
})
test("rich selected write dependencies are captured before IO and read-only verification needs no mutation port",async()=>{
 const h=await harness();try{const value=request(),plan=await h.service.plan(APP,BOT,value);await h.service.execute(APP,BOT,value,plan.digest);delete (h.client as unknown as Record<string,unknown>).createGuildRichEmbedMessage;assert.equal((await h.service.verify(APP,BOT,value)).status,"verified");h.calls.length=0;await assert.rejects(async()=>h.service.execute(APP,BOT,request({operationKey:"missing-selected-port"}),plan.digest));assert.equal(h.calls.length,0);assert.equal(h.state.writes,1)}finally{await h.cleanup()}
})
test("rich own native callback metadata is never read during method capture",async()=>{
 const h=await harness();try{let callbacks=0;const value=request(),plan=await h.service.plan(APP,BOT,value);for(const key of ["name","length"])Object.defineProperty(h.client.createGuildRichEmbedMessage,key,{configurable:true,get(){callbacks++;return "PRIVATE_CALLBACK_METADATA"}});assert.equal((await h.service.execute(APP,BOT,value,plan.digest)).status,"completed");assert.equal(callbacks,0)}finally{await h.cleanup()}
})
test("rich cancellation after LAST pending receipt prevents dispatch",async()=>{
 const h=await harness();try{const controller=new AbortController(),value=request(),plan=await h.service.plan(APP,BOT,value),get=h.store.get.bind(h.store);h.store.get=async(kind,key)=>{const receipt=await get(kind,key);if(receipt?.status==="pending")controller.abort();return receipt};await assert.rejects(h.service.execute(APP,BOT,value,plan.digest,{signal:controller.signal}));assert.equal(h.state.writes,0);assert.equal((await get("embed-message",operationKeyHash(value.operationKey)))!.status,"failed")}finally{await h.cleanup()}
})
test("rich owned before-state rejects unsupported envelopes and ambiguous decorations",async()=>{
 for(const change of [(raw:DiscordMessage)=>({...raw,pinned:true}),(raw:DiscordMessage)=>({...raw,flags:4096}),(raw:DiscordMessage)=>({...raw,tts:true}),(raw:DiscordMessage)=>({...raw,author:{...raw.author,id:USER}}),(raw:DiscordMessage)=>({...raw,attachments:[{id:MESSAGE}]}),(raw:DiscordMessage)=>({...raw,components:[{type:1}]}),(raw:DiscordMessage)=>({...raw,message_reference:{message_id:REPLY},type:19}),(raw:DiscordMessage)=>({...raw,poll:{question:{text:"PRIVATE"}}}),(raw:DiscordMessage)=>({...raw,webhook_id:USER}),(raw:DiscordMessage)=>({...raw,embeds:[{type:"video",url:"https://rich.example.test/video"}]})]){const h=await harness();try{h.state.message=change(beforeMessage()) as DiscordMessage;await assert.rejects(h.service.plan(APP,BOT,edit()));assert.equal(h.state.writes,0);assert.equal(h.entries.length,0)}finally{await h.cleanup()}}
})
test("rich authorized user notification must be visible in the plain caption",async()=>{
 const h=await harness();try{await assert.rejects(h.service.plan(APP,BOT,request({content:"",notifyUserIds:[USER],embeds:[{title:`Embed-only <@${USER}>`}]})));assert.equal(h.state.writes,0);assert.equal(h.entries.length,0)}finally{await h.cleanup()}
})
test("rich creation requires exact own response nonce and pristine edit timestamp",async()=>{
 for(const corrupt of [(raw:DiscordMessage)=>{delete raw.nonce;return raw},(raw:DiscordMessage)=>({...raw,nonce:"wrong-nonce"}),(raw:DiscordMessage)=>({...raw,edited_timestamp:TIME})]){const h=await harness();try{const value=request(),plan=await h.service.plan(APP,BOT,value);h.state.response=corrupt;await assert.rejects(h.service.execute(APP,BOT,value,plan.digest),EmbedMessageExecutionError);assert.equal((await h.store.get("embed-message",operationKeyHash(value.operationKey)))!.status,"uncertain")}finally{await h.cleanup()}}
 for(const corrupt of [(raw:DiscordMessage)=>({...raw,nonce:"wrong-get-nonce"}),(raw:DiscordMessage)=>({...raw,edited_timestamp:TIME})]){const h=await harness();try{const value=request(),plan=await h.service.plan(APP,BOT,value);h.state.readback=corrupt;await assert.rejects(h.service.execute(APP,BOT,value,plan.digest),EmbedMessageExecutionError)}finally{await h.cleanup()}}
})
test("rich edits preserve the original creation timestamp and require edit timestamp agreement",async()=>{
 for(const changeCreation of [true,false]){const h=await harness();try{h.state.message=beforeMessage();const value=edit(),plan=await h.service.plan(APP,BOT,value);if(changeCreation){h.state.response=raw=>({...raw,timestamp:"2026-11-24T00:00:02.000Z"});h.state.readback=raw=>h.state.writes?{...raw,timestamp:"2026-11-24T00:00:02.000Z"}:raw}else h.state.readback=raw=>h.state.writes?{...raw,edited_timestamp:"2026-11-24T00:00:02.000Z"}:raw;await assert.rejects(h.service.execute(APP,BOT,value,plan.digest),EmbedMessageExecutionError);assert.equal(h.state.writes,1)}finally{await h.cleanup()}}
})
test("rich planning accounts for every native control at the complete wire boundary",async()=>{
 const {DiscordClient}=await import("../src/discord-client.js"),{normalizeGuildRichEmbedLayout,compileNormalizedGuildRichEmbedLayout}=await import("../src/guild-rich-embed.js")
 const h=await harness();try{
  const maximum=65_536;let embeds:NonNullable<GuildRichEmbedMessageRequest["embeds"]>|undefined,captionLength=0
  for(let length=1500;length<1650;length++){
   const media="https://rich.example.test/"+"x".repeat(length),footer="http://footer.example.test/"+"x".repeat(length)
   const rows=Array.from({length:10},()=>({titleUrl:media,imageUrl:media,thumbnailUrl:media,footerText:"F",footerIconUrl:footer}))
   const wire={allowed_mentions:{parse:[],replied_user:false},content:"",embeds:compileNormalizedGuildRichEmbedLayout(normalizeGuildRichEmbedLayout(rows)),flags:0,enforce_nonce:true,nonce:"x".repeat(25),tts:false,message_reference:{channel_id:CHANNEL,fail_if_not_exists:true,guild_id:GUILD,message_id:REPLY,type:0}}
   const needed=maximum-Buffer.byteLength(JSON.stringify(wire));if(needed>=0&&needed<2000){embeds=rows;captionLength=needed;break}
  }
  assert.ok(embeds);const caption="x".repeat(captionLength),atLimit=request({content:caption,embeds,replyToMessageId:REPLY}),overflow=request({content:caption+"x",embeds,replyToMessageId:REPLY})
  const plan=await h.service.plan(APP,BOT,atLimit);assert.ok(plan.target.requestBytes<maximum)
  await assert.rejects(h.service.plan(APP,BOT,overflow),"The entire native envelope must fit before pending reservation")
  assert.equal(h.state.writes,0);assert.equal(h.state.coordinates,0);assert.equal(h.entries.length,0);assert.equal(await h.store.get("embed-message",operationKeyHash(overflow.operationKey)),undefined)
  let fetches=0,actualBytes=0
  const client=new DiscordClient({token:TOKEN,apiBaseUrl:"https://guild-rich-wire.invalid/api/v10",maxRetries:0,fetchImplementation:async(_input,init)=>{fetches++;assert.equal(typeof init?.body,"string");actualBytes=Buffer.byteLength(init!.body as string);const wire=JSON.parse(init!.body as string) as {enforce_nonce:boolean;message_reference:{channel_id:string;type:number}};assert.equal(wire.enforce_nonce,true);assert.equal(wire.message_reference.channel_id,CHANNEL);assert.equal(wire.message_reference.type,0);return new Response("{}",{status:200})}})
  const input={allowedMentions:{parse:[] as [],replied_user:false},content:caption,embeds:compileNormalizedGuildRichEmbedLayout(normalizeGuildRichEmbedLayout(embeds)),nonce:"x".repeat(25),delivery:"ordinary" as const,reply:{guildId:GUILD,messageId:REPLY}}
  await assert.rejects(client.createGuildRichEmbedMessage(CHANNEL,{...input,content:caption+"x"}));assert.equal(fetches,0)
  await client.createGuildRichEmbedMessage(CHANNEL,input);assert.equal(fetches,1);assert.equal(actualBytes,maximum)
 }finally{await h.cleanup()}
})
test("guild rich distinct processes authenticate preserve-caption completion and retain uncertainty quarantine",async t=>{
 const root=await mkdtemp(join(tmpdir(),"guildcontrol-rich-process-"));try{
  for(const outcome of ["completed","uncertain"]){const directory=join(root,outcome);await mkdir(directory);const rows:{pid:number;phase:string;writes:number;outcome:string}[]=[]
   for(const phase of ["write","restart"]){const child=spawnSync(process.execPath,["--import","tsx",fileURLToPath(import.meta.url),"--guild-rich-worker",directory,phase,outcome],{cwd:process.cwd(),encoding:"utf8",timeout:20_000});assert.equal(child.status,0,child.stdout+child.stderr);const line=child.stdout.split("\n").find(row=>row.startsWith("GUILD_RICH_WORKER="));assert.ok(line);rows.push(JSON.parse(line.slice("GUILD_RICH_WORKER=".length)) as typeof rows[number])}
   assert.notEqual(rows[0]?.pid,rows[1]?.pid);assert.equal(rows[0]?.writes,1);assert.equal(rows[1]?.writes,0);t.diagnostic(JSON.stringify({outcome,rows}))
  }
 }finally{await rm(root,{recursive:true,force:true})}
})
}
async function processWorker():Promise<void>{
 const [directory,phase,outcome]=process.argv.slice(3);assert.ok(directory&&phase&&outcome)
 globalThis.fetch=async()=>{globalCalls++;throw Error("Unexpected global network")}
 const h=await harness();try{
  const store=new FileOperationStore(join(directory,"operations")),activity=new JsonlActivityLog(join(directory,"activity.jsonl")),coordinator=new FileWriteCoordinator(join(directory,"coordination"),store)
  const service=new rich!.GuildRichEmbedMessageService({...h.options,operationStore:store,activityStore:activity,writeCoordinator:coordinator,planKey:new Uint8Array(32).fill(phase==="write"?4:17)})
  const value=edit()
  if(phase==="write"){
   h.state.message=beforeMessage([{title:"Before title"}]);const plan=await service.plan(APP,BOT,value)
   if(outcome==="uncertain")h.state.readback=raw=>{if(h.state.writes>0)throw new DiscordApiError({status:403,code:50013,method:"GET",route:"/PRIVATE_PROCESS",message:"PRIVATE_PROCESS"});return raw}
   if(outcome==="completed")assert.equal((await service.execute(APP,BOT,value,plan.digest)).status,"completed")
   else await assert.rejects(service.execute(APP,BOT,value,plan.digest),WriteCoordinationQuarantinedError)
   await writeFile(join(directory,"synthetic-provider.json"),JSON.stringify(h.state.message));await writeFile(join(directory,"reviewed-digest.json"),JSON.stringify({digest:plan.digest}))
  }else{
   h.state.message=JSON.parse(await readFile(join(directory,"synthetic-provider.json"),"utf8")) as DiscordMessage
   const {digest}=JSON.parse(await readFile(join(directory,"reviewed-digest.json"),"utf8")) as {digest:string}
   const verification=await service.verify(APP,BOT,value);assert.equal(verification.status,outcome==="completed"?"verified":"blocked");assert.equal(verification.requestMatched,outcome==="completed")
   await assert.rejects(service.execute(APP,BOT,value,digest),EmbedMessageOperationConflictError)
   if(outcome==="uncertain")await assert.rejects(coordinator.run({kind:"embed-message",operationKeyHash:"sha256:"+"9".repeat(64),planDigest:digest,targets:[writeResourceTarget("message",MESSAGE)]},async()=>{throw Error("Unexpected replay")}),WriteCoordinationQuarantinedError)
   if(outcome==="completed"){
    h.state.message.content="Private candidate caption drift";const mismatch=await service.verify(APP,BOT,value);assert.equal(mismatch.reason,"request-mismatch");assert.equal(mismatch.requestMatched,false)
    h.state.message.content="Before caption";h.state.message.embeds=[{title:"Different private title"}];const changed=await service.verify(APP,BOT,value);assert.equal(changed.status,"drifted");assert.equal(changed.readbackMatched,false)
   }
   assert.equal(h.state.writes,0)
  }
  const durable=await durableText(join(directory,"operations"))+await durableText(join(directory,"coordination"))+await readFile(join(directory,"activity.jsonl"),"utf8")
  assert.doesNotMatch(durable,/Before caption|Before title|Private title|private-image|private-icon|Private role|Private guild|PRIVATE_PROCESS|"delivery"|"embeds"|"content"/);assert.equal(globalCalls,0)
  console.log("GUILD_RICH_WORKER="+JSON.stringify({pid:process.pid,phase,writes:h.state.writes,outcome}))
 }finally{await h.cleanup()}
}
