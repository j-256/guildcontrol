import assert from "node:assert/strict"
import test from "node:test"
import { ChannelAdministrationService, normalizeChannelCreationRequest, type ChannelCreationRequest, type ChannelAdministrationServiceOptions } from "../src/channel-administration-service.js"
import { DISCORD_CHANNEL_FLAGS } from "../src/constants.js"
import { GatewayChannelLayoutStore } from "../src/gateway-channel-layout.js"
import { DISCORD_PERMISSIONS as P, type PrincipalPermissionResult } from "../src/permissions.js"
import type { DiscordChannel } from "../src/types.js"
import type { OperationReceipt } from "../src/operation-store.js"

const APP="100", BOT="200", GUILD="300", PARENT="400", EXISTING="401", CREATED="500", ROLE="600", MEMBER="700", OWNER="800"
const NOW="2026-11-17T00:00:00.000Z"
const initial={mode:"restricted-view",base:"empty",connectorView:"allow",audience:[{kind:"role",roleId:ROLE}]} as const
function request(extra:Record<string,unknown>={}):ChannelCreationRequest { return {guildId:GUILD,kind:"text",name:"reviewed-channel",auditReason:"Reviewed initial policy",operationKey:"initial-overwrites-backend-001",initialOverwrites:initial,...extra} as ChannelCreationRequest }
function fixture() {
 const gateway=new GatewayChannelLayoutStore({enabled:true,guildIds:new Set([GUILD])})
 const parent:DiscordChannel={id:PARENT,guild_id:GUILD,type:4,name:"Parent",parent_id:null,position:0,permission_overwrites:[]}
 const existing:DiscordChannel={id:EXISTING,guild_id:GUILD,type:0,name:"Existing",parent_id:null,position:1,permission_overwrites:[]}
 gateway.ingestDispatch("GUILD_CREATE",{id:GUILD,channels:[parent,existing]})
 const state={created:null as DiscordChannel|null,receipt:undefined as OperationReceipt|undefined,posts:0,exact:0,finishes:0,dispatch:true,activities:[] as unknown[],beforeWrite:()=>{},afterPending:()=>{},beforeGet:()=>{},getCalls:0,response:(v:DiscordChannel)=>v,inventory:()=>{},permissions:P.VIEW_CHANNEL|P.MANAGE_CHANNELS,scopes:[] as string[],members:new Map([[MEMBER,{user:{id:MEMBER,bot:false},roles:[],communication_disabled_until:null}]])}
 const client={
  async getCurrentApplication(){return {id:APP,bot:{id:BOT,bot:true},name:"App",description:""}}, async getCurrentUser(){return {id:BOT,bot:true,username:"Bot"}},
  async getGuild(){return {id:GUILD,name:"Guild",owner_id:OWNER,features:[] as string[]}},async getGuildMember(_guild:string,id:string){return id===BOT?{user:{id:BOT,bot:true},roles:[],communication_disabled_until:null}:state.members.get(id)},
  async getGuildRoles(){return [{id:GUILD,name:"Everyone",permissions:state.permissions.toString(),position:0,managed:false},{id:ROLE,name:"Audience",permissions:"0",position:1,managed:false}]},
  async getGuildChannelCreationInventory(){state.inventory();return [parent,existing,...state.created?[state.created]:[]]}, async getCreatedGuildChannel(){state.exact++;return state.created},
  async getGuildChannels(){throw new Error("Legacy inventory")},async getChannel(){return parent}, async listGuildEmojiEligibility(){return [] as {id:string;available:boolean;managed:boolean;roleIds:string[]}[]},async listGuildVoiceRegions(){return []},async createGuildChannel(){throw new Error("Legacy create")},
  async createGuildChannelWithInitialOverwrites(_guild:string,input:any){state.posts++;state.beforeWrite();state.created={id:CREATED,guild_id:GUILD,type:input.type,name:input.name,parent_id:input.parentId??null,position:input.position??5,permission_overwrites:input.permissionOverwrites.map((r:any)=>({...r})),...(input.defaultReactionEmoji?{default_reaction_emoji:{emoji_id:input.defaultReactionEmoji.emojiId,emoji_name:input.defaultReactionEmoji.emojiName}}:{}),nsfw:input.nsfw,topic:input.topic??null,rate_limit_per_user:input.rateLimitPerUser,default_auto_archive_duration:input.defaultAutoArchiveDuration};if(state.dispatch)gateway.ingestDispatch("CHANNEL_CREATE",state.created);return state.response(state.created)},
 }
 const policy={assertChannelReadable(){return GUILD},assertChannelCreationAllowed(){},assertChannelInitialOverwritesAllowed(){},assertChannelInitialOverwriteRoleAllowed(_guild:string,id:string){state.scopes.push(`role:${id}`)},assertChannelInitialOverwriteUserAllowed(_guild:string,id:string){state.scopes.push(`member:${id}`)}}
 const operations={async get(){state.getCalls++;state.beforeGet();return state.receipt},async reserve(value:OperationReceipt){state.receipt=structuredClone(value);return {created:true,receipt:structuredClone(value)}},async finish(value:OperationReceipt){state.finishes++;state.receipt=structuredClone(value)}}
 const service=new ChannelAdministrationService({client,policy,operationStore:operations,activityStore:{async append(v:unknown){state.activities.push(v);if((v as any).status==="pending")state.afterPending()},async list(){return {entries:[],file:"/memory",skippedLines:0}}},layoutSource:gateway,expectedApplicationId:APP,expectedBotId:BOT,clock:()=>new Date(NOW),randomId:()=>"initial-overwrites-activity",planKey:new Uint8Array(32).fill(9),verificationTimeoutMs:50} as unknown as ChannelAdministrationServiceOptions)
 return {service,state,client,parent,existing,gateway,policy}
}

test("initial overwrite intent is retained synchronously and own undefined or scaffold selection refuses", async()=>{
 assert.deepEqual(JSON.parse(JSON.stringify((normalizeChannelCreationRequest(request()) as any).initialOverwrites)),initial)
 assert.throws(()=>normalizeChannelCreationRequest(request({initialOverwrites:undefined})))
 const f=fixture(); const {GUILD_SCAFFOLD_AUTHORITY}=await import("../src/guild-scaffold-authority.js")
 await assert.rejects(f.service.planForGuildScaffold(GUILD_SCAFFOLD_AUTHORITY as never,BOT,request() as never))
 await assert.rejects(f.service.executeForGuildScaffold(GUILD_SCAFFOLD_AUTHORITY as never,BOT,request() as never,"hmac-sha256:"+"0".repeat(64)))
})
test("selected overwrites without position use one strict create with complete exact policy evidence",async()=>{
 const f=fixture(),req=request(); const plan=await f.service.plan(BOT,req)
 assert.equal((plan as any).initialOverwriteEvidence.base,"empty");assert.equal(plan.initialPositionEvidence,undefined);assert.equal(plan.target.position,undefined)
 const result=await f.service.execute(BOT,req,plan.digest)
 assert.equal(result.status,"completed");assert.equal(f.state.posts,1);assert.equal(f.state.exact,1)
 assert.equal(f.state.created?.position,5);assert.equal(f.state.created?.permission_overwrites?.length,3)
 assert.ok(f.state.scopes.includes(`role:${ROLE}`));assert.equal((result.observed as any).initialOverwrites.length,3)
})

test("optional selected overwrite position remains bound after first Gateway candidate",async()=>{
 const {InitialChannelPositionWatch}=await import("../src/channel-initial-position.js")
 const f=fixture(),baseline=f.gateway.getChannelLayout(GUILD)!
 const watch=new InitialChannelPositionWatch(f.gateway,baseline,{parentId:null,type:0,allowUnspecifiedPosition:true} as never,50)
 watch.arm()
 const created:DiscordChannel={id:CREATED,guild_id:GUILD,type:0,parent_id:null,name:"New",position:7,permission_overwrites:[]}
 f.gateway.ingestDispatch("CHANNEL_CREATE",created)
 assert.doesNotThrow(()=>watch.expect(CREATED,7))
 await watch.wait()
 f.gateway.ingestDispatch("CHANNEL_UPDATE",{...created,position:8})
 assert.throws(()=>watch.assertPost(f.gateway.getChannelLayout(GUILD)!))
 watch.close()
})

test("initial overwrite and raw position compose without weakening exact raw proof",async()=>{
 const f=fixture(),req=request({position:0});const plan=await f.service.plan(BOT,req)
 assert.equal(plan.initialPositionEvidence?.requestedPosition,0)
 const result=await f.service.execute(BOT,req,plan.digest);assert.equal(result.observed.position,0);assert.equal(f.state.posts,1)
})

test("parent replacement is explicit and discarded restrictions are exact scoped",async()=>{
 const f=fixture();f.state.permissions|=P.SEND_MESSAGES;f.parent.permission_overwrites=[{id:ROLE,type:0,allow:"0",deny:P.SEND_MESSAGES.toString()}]
 await assert.rejects(f.service.plan(BOT,request({parentId:PARENT})))
 const req=request({parentId:PARENT,initialOverwrites:{...initial,acknowledgeParentReplacement:true}})
 const plan=await f.service.plan(BOT,req);assert.ok(f.state.scopes.includes(`role:${ROLE}`));assert.equal(plan.initialOverwriteEvidence?.discardedParentOverwrites.length,1)
 assert.ok((plan.initialOverwriteEvidence as any).parentPrincipalImpacts.find((r:any)=>r.subjectId===ROLE).missingPermissions.includes("SEND_MESSAGES"))
 assert.equal(plan.initialOverwriteEvidence?.principalImpacts.find(r=>r.subjectId===ROLE)?.missingPermissions.includes("SEND_MESSAGES"),false)
 const result=await f.service.execute(BOT,req,plan.digest);assert.equal(result.status,"completed")
 assert.equal(f.state.created?.permission_overwrites?.some(row=>row.deny===P.SEND_MESSAGES.toString()),false)
})

test("parent-based explicit named changes preserve unrelated restrictions and permit acknowledged empty replacement",async()=>{
 const f=fixture();f.parent.permission_overwrites=[{id:GUILD,type:0,allow:"0",deny:P.SEND_MESSAGES.toString()}];f.state.permissions|=P.SEND_MESSAGES
 const req=request({parentId:PARENT,initialOverwrites:{mode:"explicit",base:"parent",targets:[{target:{kind:"role",roleId:ROLE},changes:[{permission:"VIEW_CHANNEL",state:"allow"}]}]}})
 const plan=await f.service.plan(BOT,req);await f.service.execute(BOT,req,plan.digest)
 assert.equal(f.state.created?.permission_overwrites?.find(row=>row.id===GUILD)?.deny,P.SEND_MESSAGES.toString())
 const other=fixture(),empty=request({parentId:PARENT,initialOverwrites:{mode:"explicit",base:"empty",acknowledgeParentReplacement:true,targets:[]}})
 const selected=await other.service.plan(BOT,empty);await other.service.execute(BOT,empty,selected.digest);assert.deepEqual(other.state.created?.permission_overwrites,[])
})

test("guild subset includes denied and inherited bits and outgoing MANAGE_ROLES requires administrator",async()=>{
 for(const permission of ["SEND_MESSAGES","MANAGE_ROLES"]){const f=fixture();if(permission==="MANAGE_ROLES")f.state.permissions|=P.MANAGE_ROLES
 const req=request({initialOverwrites:{mode:"explicit",base:"empty",targets:[{target:{kind:"role",roleId:ROLE},changes:[{permission,state:"deny"}]}]}})
 await assert.rejects(f.service.plan(BOT,req));assert.equal(f.state.posts,0)}
 const f=fixture();f.parent.permission_overwrites=[{id:ROLE,type:0,allow:P.SEND_MESSAGES.toString(),deny:"0"}]
 await assert.rejects(f.service.plan(BOT,request({parentId:PARENT,initialOverwrites:{mode:"explicit",base:"parent",targets:[]}})));assert.equal(f.state.posts,0)
})

test("ordinary owner and bot member targets refuse and inherited positive bot rows still require exact scope",async()=>{
 for(const id of [OWNER,BOT]){const f=fixture();await assert.rejects(f.service.plan(BOT,request({initialOverwrites:{mode:"explicit",base:"empty",targets:[{target:{kind:"member",userId:id},changes:[{permission:"VIEW_CHANNEL",state:"allow"}]}]}})));assert.equal(f.state.posts,0)}
 const f=fixture();f.parent.permission_overwrites=[{id:BOT,type:1,allow:P.VIEW_CHANNEL.toString(),deny:"0"}]
 const req=request({parentId:PARENT,initialOverwrites:{mode:"explicit",base:"parent",targets:[]}})
 await f.service.plan(BOT,req);assert.ok(f.state.scopes.includes(`member:${BOT}`))
})

test("postpending parent or role authority changes refuse before create",async()=>{
 for(const variant of ["parent","roles"]){const f=fixture(),req=request({parentId:PARENT,initialOverwrites:{...initial,acknowledgeParentReplacement:true}});const plan=await f.service.plan(BOT,req)
 f.state.afterPending=()=>{if(variant==="parent")f.parent.permission_overwrites=[{id:ROLE,type:0,allow:P.VIEW_CHANNEL.toString(),deny:"0"}];else f.state.permissions|=P.SEND_MESSAGES}
 await assert.rejects(f.service.execute(BOT,req,plan.digest));assert.equal(f.state.posts,0)}
})

test("malformed or mismatching complete create policy cannot be rescued by GET",async()=>{
 for(const variant of ["missing","wrong","duplicate"]){const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 f.state.response=value=>{const copy=structuredClone(value);if(variant==="missing")delete copy.permission_overwrites;else if(variant==="wrong")copy.permission_overwrites=[];else copy.permission_overwrites!.push({...copy.permission_overwrites![0]!});return copy}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>{const r=(error as any).result;assert.equal(r.status,"uncertain");assert.equal(r.channelId,CREATED);assert.equal(r.error,"InitialChannelOverwriteVerificationError");assert.match(String(error),/permission/);return true});assert.equal(f.state.posts,1);assert.equal(f.state.exact,0)}
})

test("visible survivor overwrite drift fails even when Gateway topology is unchanged",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 f.state.beforeWrite=()=>{f.existing.permission_overwrites=[{id:GUILD,type:0,allow:"0",deny:P.VIEW_CHANNEL.toString()}]}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>(error as any).result.status==="uncertain");assert.equal(f.state.posts,1)
})

test("selected request callbacks never run and unavailable new client refuses before provider reads",async()=>{
 let callbacks=0;const req=request();Object.defineProperty(req,"initialOverwrites",{enumerable:true,get(){callbacks++;return initial}})
 assert.throws(()=>normalizeChannelCreationRequest(req));assert.equal(callbacks,0)
 const f=fixture();let reads=0;f.client.getCurrentApplication=async()=>{reads++;throw new Error("private")};(f.client as any).createGuildChannelWithInitialOverwrites=undefined
 await assert.rejects(f.service.plan(BOT,request()));assert.equal(reads,0)
})

test("discarded parent deny-only ordinary rows and preset residual removals require exact scope",async()=>{
 for(const mode of ["discard","preset"]){const f=fixture();f.parent.permission_overwrites=[{id:ROLE,type:0,allow:mode==="preset"?P.VIEW_CHANNEL.toString():"0",deny:mode==="discard"?P.SEND_MESSAGES.toString():"0"}]
 f.policy.assertChannelInitialOverwriteRoleAllowed=()=>{throw new Error("private-scope-marker")}
 const req=request({parentId:PARENT,initialOverwrites:mode==="discard"?{mode:"explicit",base:"empty",acknowledgeParentReplacement:true,targets:[]}:{mode:"restricted-view",base:"parent",audience:[],connectorView:"allow"}})
 await assert.rejects(f.service.plan(BOT,req),error=>{assert.doesNotMatch(String(error),/private-scope-marker/);return true});assert.equal(f.state.posts,0)}
})

test("fresh target membership and restricted administrator audience cannot be inferred",async()=>{
 for(const id of ["701",MEMBER]){const f=fixture();if(id===MEMBER){f.state.permissions|=P.ADMINISTRATOR}
 const req=request({initialOverwrites:{mode:"restricted-view",base:"empty",connectorView:"allow",audience:[{kind:"member",userId:id}]}})
 await assert.rejects(f.service.plan(BOT,req));assert.equal(f.state.posts,0)}
})

test("last full receipt refusal does not overwrite an unproven foreign reservation",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req);let reads=0
 f.state.afterPending=()=>{f.state.beforeGet=()=>{if(++reads===2)f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"}}}
 await assert.rejects(f.service.execute(BOT,req,plan.digest));assert.equal(f.state.posts,0);assert.equal(f.state.receipt?.activityId,"foreign-activity");assert.equal(f.state.receipt?.status,"pending")
})

test("new mutation method is selected before the last stored receipt proof",async()=>{
 const f=fixture(),req=request();const method=f.client.createGuildChannelWithInitialOverwrites;let reads=0,lastMutationLookup=0
 f.state.beforeGet=()=>{reads++}
 Object.defineProperty(f.client,"createGuildChannelWithInitialOverwrites",{get(){lastMutationLookup=reads;return method},enumerable:true})
 const plan=await f.service.plan(BOT,req);await f.service.execute(BOT,req,plan.digest)
 assert.ok(lastMutationLookup<reads);assert.equal(f.state.posts,1)
})

test("postdispatch exact GET authority drift is uncertain without repair",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 const exact=f.client.getCreatedGuildChannel;f.client.getCreatedGuildChannel=async()=>{f.state.permissions|=P.SEND_MESSAGES;return exact()}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>(error as any).result.status==="uncertain");assert.equal(f.state.posts,1)
})

test("new transport closed-graph failure retains only its canonical known response ID",async()=>{
 const {InitialChannelOverwriteResponseError}=await import("../src/discord-client.js")
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 f.client.createGuildChannelWithInitialOverwrites=async()=>{f.state.posts++;throw new InitialChannelOverwriteResponseError(CREATED)}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"uncertain");assert.equal((error as any).result.channelId,CREATED);return true});assert.equal(f.state.exact,0)
})

test("a baseline response ID refuses before GET even without a fast Gateway dispatch",async()=>{
 const f=fixture(),req=request();f.state.dispatch=false;const plan=await f.service.plan(BOT,req)
 f.state.response=value=>({...value,id:EXISTING})
 await assert.rejects(f.service.execute(BOT,req,plan.digest));assert.equal(f.state.exact,0);assert.equal(f.state.posts,1)
})


test("opaque hidden topology remains bounded without vetoing selected overwrite creation",async()=>{
 const f=fixture();f.gateway.ingestDispatch("CHANNEL_CREATE",{id:"402",guild_id:GUILD,type:99,parent_id:PARENT,position:2,flags:DISCORD_CHANNEL_FLAGS.channelObfuscated})
 const req=request({parentId:PARENT,initialOverwrites:{...initial,acknowledgeParentReplacement:true}}),plan=await f.service.plan(BOT,req)
 assert.equal(plan.parent?.visibleChildren,0);assert.equal(plan.parent?.completeChildren,1);assert.equal(plan.initialOverwriteEvidence?.topologyCoverage,"complete")
 const result=await f.service.execute(BOT,req,plan.digest);assert.equal(result.status,"completed");assert.equal(f.state.posts,1)
})

test("inherited initial overwrite selection refuses without invoking prototype callbacks",()=>{
 for(const kind of ["data","undefined","accessor"]){let reads=0;const prototype=Object.create(null)
 Object.defineProperty(prototype,"initialOverwrites",kind==="accessor"?{get(){reads++;return initial},enumerable:true}:{value:kind==="undefined"?undefined:initial,enumerable:true})
 const value=request();delete value.initialOverwrites;Object.setPrototypeOf(value,prototype)
 assert.throws(()=>normalizeChannelCreationRequest(value),RangeError);assert.equal(reads,0)
 }
 let traps=0;const proxy=new Proxy({}, {get(){traps++;return undefined},has(){traps++;return false},getOwnPropertyDescriptor(){traps++;return undefined},getPrototypeOf(){traps++;return null}})
 const value=request();delete value.initialOverwrites;Object.setPrototypeOf(value,proxy)
 assert.throws(()=>normalizeChannelCreationRequest(value),RangeError);assert.equal(traps,0)
 const ordinary=request();delete ordinary.initialOverwrites;Object.setPrototypeOf(ordinary,{unrelated:true})
 assert.equal(normalizeChannelCreationRequest(ordinary).kind,"text")
})

test("a callable carrying initial overwrite intent cannot fall through to legacy normalization",()=>{
 const callable=()=>{}
 Object.defineProperty(callable,"name",{value:"callable",writable:true,configurable:true})
 Object.assign(callable,request())
 assert.throws(()=>normalizeChannelCreationRequest(callable as never),RangeError)
})


test("overwrite-only forum custom emoji evidence is captured without provider callbacks",async()=>{
 for(const kind of ["accessor","proxy","valid"]){const f=fixture();let callbacks=0
 f.client.getGuild=async()=>({id:GUILD,name:"Guild",owner_id:OWNER,features:["COMMUNITY"]})
 const row={id:"900",available:true,managed:false,roleIds:[] as string[]}
 const evidence=kind==="accessor"?Object.defineProperty(row,"available",{enumerable:true,get(){callbacks++;return true}}):kind==="proxy"?new Proxy(row,{getPrototypeOf(){callbacks++;return Object.prototype},get(target,key){callbacks++;return Reflect.get(target,key)}}):row
 f.client.listGuildEmojiEligibility=async()=>[evidence]
 const req=request({kind:"forum",forumSettings:{defaultReactionEmoji:{emojiId:"900",emojiName:null}}})
 if(kind==="valid"){const plan=await f.service.plan(BOT,req);assert.equal(plan.forumEmojiEvidence?.inventoryCount,1);await f.service.execute(BOT,req,plan.digest);assert.equal(f.state.posts,1)}
 else await assert.rejects(f.service.plan(BOT,req),error=>{assert.match(String(error),/permission/);assert.doesNotMatch(String(error),/position/);return true})
 assert.equal(callbacks,0)
 }
})


test("strict reserved reviews and LAST reads never finish unreadable or foreign ownership",async()=>{
 for(const variant of ["overwrites","position"])for(const phase of [1,2])for(const failure of ["foreign","accessor","proxy","throw"]){
  const f=fixture(),req=request(variant==="position"?{position:0}:{});if(variant==="position")delete req.initialOverwrites
  const plan=await f.service.plan(BOT,req);let reads=0,callbacks=0
  f.state.afterPending=()=>{f.state.beforeGet=()=>{if(++reads!==phase)return
   if(failure==="foreign")f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"}
   if(failure==="accessor")Object.defineProperty(f.state.receipt!,"activityId",{get(){callbacks++;return "foreign"},enumerable:true})
   if(failure==="proxy")f.state.receipt=new Proxy(f.state.receipt!,{getPrototypeOf(){callbacks++;return Object.prototype}})
   if(failure==="throw")throw new Error("private-unreadable-receipt")
  }}
  await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"failed");assert.doesNotMatch(JSON.stringify(error),/private-unreadable/);return true})
  assert.equal(f.state.posts,0,`${variant}/${phase}/${failure}`);assert.equal(f.state.finishes,0,`${variant}/${phase}/${failure}`);assert.equal(callbacks,0,`${variant}/${phase}/${failure}`)
 }
})

test("postdispatch ownership loss preserves known ID and uncertainty without terminal receipt writes",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req);let reads=0
 f.state.afterPending=()=>{f.state.beforeGet=()=>{if(++reads===3)throw new Error("private-postdispatch-receipt")}}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>{const result=(error as any).result;assert.equal(result.status,"uncertain");assert.equal(result.channelId,CREATED);return true})
 assert.equal(f.state.posts,1);assert.equal(f.state.finishes,0);assert.ok(f.state.activities.some(row=>(row as any).status==="uncertain"))
})

test("valid owned receipt followed by authority loss still settles failed normally",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 f.state.afterPending=()=>{f.state.permissions=P.VIEW_CHANNEL}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>(error as any).result.status==="failed")
 assert.equal(f.state.posts,0);assert.equal(f.state.finishes,1);assert.equal(f.state.receipt?.status,"failed")
})

test("an early fresh-review gate cannot finish a foreign reservation",async()=>{
 for(const variant of ["overwrites","position"]){const f=fixture(),req=request(variant==="position"?{position:0}:{});if(variant==="position")delete req.initialOverwrites
 const plan=await f.service.plan(BOT,req)
 f.state.afterPending=()=>{f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};if(variant==="position")f.policy.assertChannelCreationAllowed=()=>{throw new Error("private-early-gate")};else f.policy.assertChannelInitialOverwritesAllowed=()=>{throw new Error("private-early-gate")}}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>(error as any).result.status==="failed")
 assert.equal(f.state.posts,0);assert.equal(f.state.finishes,0,variant);assert.equal(f.state.receipt?.activityId,"foreign-activity")
 }
})

test("postdispatch early review failure preserves known ID without finishing foreign ownership",async()=>{
 const f=fixture(),req=request();const plan=await f.service.plan(BOT,req)
 const exact=f.client.getCreatedGuildChannel;f.client.getCreatedGuildChannel=async()=>{f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};f.policy.assertChannelInitialOverwritesAllowed=()=>{throw new Error("private-postdispatch-gate")};return exact()}
 await assert.rejects(f.service.execute(BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"uncertain");assert.equal((error as any).result.channelId,CREATED);return true})
 assert.equal(f.state.posts,1);assert.equal(f.state.finishes,0);assert.equal(f.state.receipt?.activityId,"foreign-activity")
})

test("an explicit empty set reviews everyone and connector access before and after parent replacement",async()=>{
 const f=fixture();f.state.permissions|=P.SEND_MESSAGES;f.parent.permission_overwrites=[{id:GUILD,type:0,allow:"0",deny:P.SEND_MESSAGES.toString()}]
 const req=request({parentId:PARENT,initialOverwrites:{mode:"explicit",base:"empty",acknowledgeParentReplacement:true,targets:[]}}),plan=await f.service.plan(BOT,req)
 assert.deepEqual(plan.initialOverwriteEvidence?.overwrites,[])
 for(const id of [GUILD,BOT]){
  const before: PrincipalPermissionResult | undefined = plan.initialOverwriteEvidence?.parentPrincipalImpacts.find(row=>row.subjectId===id)
  const after: PrincipalPermissionResult | undefined = plan.initialOverwriteEvidence?.principalImpacts.find(row=>row.subjectId===id)
  assert.ok(before,id);assert.ok(after,id);assert.ok(before.missingPermissions.includes("SEND_MESSAGES"));assert.equal(after.missingPermissions.includes("SEND_MESSAGES"),false)
 }
 const plain=fixture(),empty=await plain.service.plan(BOT,request({initialOverwrites:{mode:"explicit",base:"empty",targets:[]}}))
 assert.deepEqual(empty.initialOverwriteEvidence?.principalImpacts.map(row=>row.subjectId),[GUILD,BOT]);assert.deepEqual(empty.initialOverwriteEvidence?.parentPrincipalImpacts,[])
})
