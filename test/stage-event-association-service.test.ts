import assert from "node:assert/strict"
import test from "node:test"
import { StageEventAssociationService, normalizeStageEventAssociationRequest, type StageEventAssociationRequest, type StageEventAssociationServiceOptions } from "../src/stage-event-association-service.js"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import type { OperationReceipt } from "../src/operation-store.js"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JsonlActivityLog } from "../src/activity-log.js"
import { InteractionLimiter } from "../src/interaction-limiter.js"
import { DiscordApiError, InteractionRateLimitError, StageInstanceExecutionError } from "../src/errors.js"

const APP="100",BOT="200",GUILD="300",CHANNEL="400",EVENT="500",STAGE="600",OWNER="700"
const NOW="2026-11-17T00:00:00.000Z"
function event(){return {id:EVENT,guild_id:GUILD,channel_id:CHANNEL,creator_id:BOT,name:"Event",description:null,image:null,scheduled_start_time:"2026-11-16T00:00:00Z",scheduled_end_time:null,status:1,privacy_level:2,entity_type:1,entity_id:null,entity_metadata:null,recurrence_rule:null,guild_scheduled_event_exceptions:[]}}
function stage(topic="Event"){return {id:STAGE,guild_id:GUILD,channel_id:CHANNEL,topic,privacy_level:2,discoverable_disabled:false,guild_scheduled_event_id:EVENT}}
function request(extra:Record<string,unknown>={}):StageEventAssociationRequest{return {action:"start",guildId:GUILD,channelId:CHANNEL,scheduledEventId:EVENT,acknowledgeScheduledEventEffects:true,auditReason:"Reviewed linked Stage",operationKey:"stage-association-backend-0001",topic:"Event",...extra} as StageEventAssociationRequest}
function fixture(overrides:Partial<StageEventAssociationServiceOptions>={}){
 const state={event:event(),stage:null as ReturnType<typeof stage>|null,receipt:undefined as OperationReceipt|undefined,activities:[] as any[],writes:0,finishes:0,gets:0,limiterClocks:0,clockReads:0,beforeLimiter:()=>{},beforeClock:()=>{},reads:[] as string[],permissions:P.VIEW_CHANNEL|P.CONNECT|P.MANAGE_CHANNELS|P.MUTE_MEMBERS|P.MOVE_MEMBERS|P.CREATE_EVENTS,timeout:null as string|null,beforeGet:()=>{},afterPending:()=>{},afterActivity:(_row:any)=>{},afterWrite:()=>{},stageResponse:(value:ReturnType<typeof stage>)=>value}
 const client={
  async getCurrentApplication(){state.reads.push("app");return {id:APP,bot:{id:BOT,bot:true,username:"Bot"},name:"App",description:""}},async getCurrentUser(){return {id:BOT,bot:true,username:"Bot"}},
  async getChannel(){return {id:CHANNEL,guild_id:GUILD,type:13,name:"Stage",parent_id:null,permission_overwrites:[]}},async getGuild(){return {id:GUILD,name:"Guild",owner_id:OWNER}},async getGuildMember(){return {user:{id:BOT,bot:true,username:"Bot"},roles:[],communication_disabled_until:state.timeout}},async getGuildRoles(){return [{id:GUILD,permissions:state.permissions.toString(),position:0,managed:false,name:"Everyone"}]},
  async getStageInstanceForAssociation(){state.reads.push("stage");return state.stage?{kind:"present" as const,raw:state.stage}:{kind:"absent" as const,status:404 as const,code:10067 as const}},async getStageAssociationScheduledEvent(){state.reads.push("event");return state.event},
  async createAssociatedStageInstance(input:any){state.writes++;state.stage=stage(input.topic);state.event.status=2;state.afterWrite();return state.stageResponse(state.stage)},async modifyAssociatedStageInstance(_id:string,input:any){state.writes++;state.stage={...state.stage!,topic:input.topic};state.afterWrite();return state.stageResponse(state.stage)},async deleteAssociatedStageInstance(){state.writes++;state.stage=null;if(state.event.status===1||state.event.status===2)state.event.status=3;state.afterWrite()},
 }
 const policy={assertStageEventAssociationAllowed(){},assertStageInstanceChangeAllowed(){return GUILD}}
 const operations={async get(){state.gets++;state.beforeGet();return state.receipt},async reserve(receipt:OperationReceipt){state.receipt=structuredClone(receipt);return {created:true,receipt:structuredClone(receipt)}},async finish(receipt:OperationReceipt){state.finishes++;state.receipt=structuredClone(receipt)}}
 const limiter=new InteractionLimiter({maxWritesPerMinute:10,minWriteIntervalMs:0,clock:()=>{state.limiterClocks++;state.beforeLimiter();return 0}})
 const service=new StageEventAssociationService({client,policy,operationStore:operations,activityStore:{async append(row:any){state.activities.push(row);if(row.status==="pending")state.afterPending();state.afterActivity(row)},async list(){return {entries:[],file:"/memory",skippedLines:0}}},limiter,expectedApplicationId:APP,expectedBotId:BOT,clock:()=>{state.clockReads++;state.beforeClock();return new Date(NOW)},planKey:new Uint8Array(32).fill(8),randomId:()=>"stage-association-activity",...overrides} as StageEventAssociationServiceOptions)
 return {service,state,client,policy,operations,limiter}
}

test("selected Stage requests require own closed canonical selectors and literal acknowledgement",()=>{
 const normalized=normalizeStageEventAssociationRequest(request());assert.equal(normalized.scheduledEventId,EVENT);assert.equal(normalized.mode,"scheduled-event")
 for(const extra of [{scheduledEventId:undefined},{scheduledEventId:null},{scheduledEventId:"0500"},{acknowledgeScheduledEventEffects:false},{action:"end",topic:"invalid"},{action:"update",sendStartNotification:false}])assert.throws(()=>normalizeStageEventAssociationRequest(request(extra)))
 let callbacks=0;const value=Object.defineProperty(request(),"scheduledEventId",{get(){callbacks++;return EVENT},enumerable:true});assert.throws(()=>normalizeStageEventAssociationRequest(value));assert.equal(callbacks,0)
})

test("linked Stage start performs one response and finite ordered Stage event Stage observations",async()=>{
 const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 assert.equal(plan.mode,"scheduled-event");assert.equal(plan.writeRequired,true);const result=await f.service.execute(APP,BOT,req,plan.digest)
 assert.equal(result.status,"completed");assert.equal(result.stageInstanceId,STAGE);assert.equal(result.responseMatched,true);assert.equal(result.eventMatched,true);assert.equal(result.finalStageMatched,true);assert.equal(f.state.writes,1)
 assert.deepEqual(f.state.reads.slice(-3),["stage","event","stage"]);assert.equal(f.state.receipt?.status,"completed")
 assert.doesNotMatch(JSON.stringify({activities:f.state.activities,receipt:f.state.receipt}),/Reviewed linked Stage|"Event"|preservation|remainder|topic/)
})

test("linked start and update no-ops require exact state and emit no notification or records",async()=>{
 for(const action of ["start","update"]){const f=fixture();f.state.stage=stage();f.state.event.status=2;f.state.permissions|=P.MENTION_EVERYONE;const req=request({action,...action==="start"?{sendStartNotification:true}:{}}),plan=await f.service.plan(APP,BOT,req)
 assert.equal(plan.writeRequired,false);const result=await f.service.execute(APP,BOT,req,plan.digest);assert.equal(result.status,"already-current");assert.equal(result.responseMatched,false);assert.equal(result.notificationDispatched,false);assert.equal(f.state.writes,0);assert.equal(f.state.activities.length,0);assert.equal(f.state.receipt,undefined)}
 const f=fixture();const req=request({action:"end"});delete (req as any).topic;await assert.rejects(f.service.plan(APP,BOT,req))
})

test("creator-sensitive local authority supports either own event permission and never infers missing ownership",async()=>{
 for(const scenario of ["own-create","own-manage","foreign-manage","missing-denied"]){const f=fixture();if(scenario==="own-manage"||scenario==="foreign-manage")f.state.permissions=(f.state.permissions&~P.CREATE_EVENTS)|P.MANAGE_EVENTS;if(scenario==="foreign-manage")f.state.event.creator_id=OWNER;if(scenario==="missing-denied")delete (f.state.event as any).creator_id
 if(scenario==="missing-denied")await assert.rejects(f.service.plan(APP,BOT,request()));else assert.equal((await f.service.plan(APP,BOT,request())).status,"planned")}
})


test("review clock is captured before provider evidence and never called after event evidence",async()=>{
 const f=fixture();let afterEvent=0
 f.state.beforeClock=()=>{if(f.state.reads.at(-1)==="event")afterEvent++}
 await f.service.plan(APP,BOT,request());assert.equal(afterEvent,0)
})

test("start accepts only the predeclared finite event alternatives and preserves private remainder",async()=>{
 for(const scenario of ["scheduled","active","topic","stage-id","forbidden-status","forbidden-name","remainder","time"]){const f=fixture(),req=request({topic:"Selected topic"}),plan=await f.service.plan(APP,BOT,req)
 f.state.afterWrite=()=>{if(scenario==="scheduled")f.state.event.status=1;if(scenario==="topic")f.state.event.name="Selected topic";if(scenario==="stage-id")(f.state.event as any).entity_id=STAGE;if(scenario==="forbidden-status")f.state.event.status=4;if(scenario==="forbidden-name")f.state.event.name="Other";if(scenario==="remainder")(f.state.event as any).private_unknown={changed:true};if(scenario==="time")f.state.event.scheduled_start_time="2026-11-15T00:00:00Z"}
 if(["forbidden-status","forbidden-name","remainder","time"].includes(scenario))await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>(error as any).result.status==="uncertain")
 else assert.equal((await f.service.execute(APP,BOT,req,plan.digest)).status,"completed")
 assert.equal(f.state.writes,1)
 }
})

test("linked update and end use observed status rules including terminal cleanup",async()=>{
 for(const status of [1,2,3,4]){const f=fixture();f.state.stage=stage();f.state.event.status=status;const req=request({action:"end"});delete (req as any).topic
 const plan=await f.service.plan(APP,BOT,req),result=await f.service.execute(APP,BOT,req,plan.digest)
 assert.equal(result.observed,null);assert.equal(f.state.event.status,status===4?4:3);assert.equal(f.state.writes,1)}
 for(const status of [1,2,3,4]){const f=fixture();f.state.stage=stage();f.state.event.status=status;const req=request({action:"update",topic:"Updated"})
 if(status>2)await assert.rejects(f.service.plan(APP,BOT,req));else{const plan=await f.service.plan(APP,BOT,req);assert.equal((await f.service.execute(APP,BOT,req,plan.digest)).status,"completed");assert.equal(f.state.event.status,status)}}
 const f=fixture();f.state.stage=stage();f.state.event.status=4;const req=request({action:"end"});delete (req as any).topic;const plan=await f.service.plan(APP,BOT,req);f.state.afterWrite=()=>{f.state.event.status=3};await assert.rejects(f.service.execute(APP,BOT,req,plan.digest));assert.equal(f.state.writes,1)
})

test("a malformed Stage response cannot be rescued by GET or resolve an event placeholder",async()=>{
 for(const variant of ["missing-association","wrong-topic","wrong-event"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req);let postReads=0;const read=f.client.getStageInstanceForAssociation;f.client.getStageInstanceForAssociation=async()=>{if(f.state.writes)postReads++;return read()}
 f.state.stageResponse=value=>{const raw={...value};if(variant==="missing-association")delete (raw as any).guild_scheduled_event_id;if(variant==="wrong-topic")raw.topic="Wrong";if(variant==="wrong-event")raw.guild_scheduled_event_id="501";return raw}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"uncertain");assert.equal((error as any).result.stageInstanceId,STAGE);return true});assert.equal(postReads,0);assert.equal(f.state.writes,1)}
})

test("postpending authority and event changes refuse before any mutation",async()=>{
 for(const scenario of ["permission","timeout","event","association"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 f.state.afterPending=()=>{if(scenario==="permission")f.state.permissions=P.VIEW_CHANNEL;if(scenario==="timeout")f.state.timeout="2026-11-18T00:00:00Z";if(scenario==="event")f.state.event.name="Changed";if(scenario==="association")f.state.stage=stage()}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest));assert.equal(f.state.writes,0)}
})

test("notifying start reserves shared durable budget once before fresh authority and no-op reserves none",async()=>{
 const f=fixture();f.state.permissions|=P.MENTION_EVERYONE;const req=request({sendStartNotification:true}),plan=await f.service.plan(APP,BOT,req);await f.service.execute(APP,BOT,req,plan.digest);assert.equal(f.state.limiterClocks,1)
 const noop=fixture();noop.state.stage=stage();noop.state.event.status=2;noop.state.permissions|=P.MENTION_EVERYONE;const no=await noop.service.plan(APP,BOT,req);await noop.service.execute(APP,BOT,req,no.digest);assert.equal(noop.state.limiterClocks,0)
 const drift=fixture();drift.state.permissions|=P.MENTION_EVERYONE;const before=await drift.service.plan(APP,BOT,req);drift.state.beforeLimiter=()=>{drift.state.permissions=P.VIEW_CHANNEL};await assert.rejects(drift.service.execute(APP,BOT,req,before.digest));assert.equal(drift.state.writes,0);assert.equal(drift.state.limiterClocks,1)
})

test("ordinary provider refusals stay finite and 408429503 remain uncertain without replay",async()=>{
 for(const status of [400,403,408,429,503]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req);f.client.createAssociatedStageInstance=async()=>{f.state.writes++;throw new DiscordApiError({status,code:50013,route:"private-route",method:"POST",message:"private-provider-marker"})}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,[400,403].includes(status)?"failed":"uncertain");assert.doesNotMatch(JSON.stringify(error),/private-provider|private-route/);return true});assert.equal(f.state.writes,1)}
})

test("linked topic update cannot silently change other modeled Stage metadata",async()=>{
 const f=fixture();f.state.stage=stage();const req=request({action:"update",topic:"Updated"}),plan=await f.service.plan(APP,BOT,req);let postStageReads=0
 const read=f.client.getStageInstanceForAssociation;f.client.getStageInstanceForAssociation=async()=>{if(f.state.writes)postStageReads++;return read()}
 f.state.afterWrite=()=>{f.state.stage!.discoverable_disabled=true}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>(error as any).result.status==="uncertain");assert.equal(postStageReads,0)
})


test("local notification rate errors retain only safe numeric diagnostics before any record",async()=>{
 const f=fixture();f.state.permissions|=P.MENTION_EVERYONE;const req=request({sendStartNotification:true}),plan=await f.service.plan(APP,BOT,req)
 f.limiter.reserve=()=>{throw new InteractionRateLimitError(250)}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>error instanceof InteractionRateLimitError&&error.retryAfterMs===250)
 assert.equal(f.state.writes,0);assert.equal(f.state.receipt,undefined);assert.equal(f.state.activities.length,0)
})

test("unknown private metadata stays captured while excluded profiles and counts remain outside preservation",async()=>{
 for(const changed of [false,true]){const f=fixture();(f.state.event as any).future={value:"private-remainder-before"};(f.state.event as any).creator={id:BOT,username:"private-creator-before"};(f.state.event as any).user_count=1
 const req=request({operationKey:"secret-request-key-marker-0001"}),plan=await f.service.plan(APP,BOT,req)
 assert.doesNotMatch(JSON.stringify(plan),/private-remainder-before|private-remainder-after|private-creator-before|private-creator-after|secret-request-key/)
 f.state.afterWrite=()=>{(f.state.event as any).creator.username="private-creator-after";(f.state.event as any).user_count=9;if(changed)(f.state.event as any).future.value="private-remainder-after"}
 if(changed)await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.doesNotMatch(JSON.stringify(error),/private-remainder-before|private-remainder-after|private-creator-before|private-creator-after|secret-request-key/);return true});else{const result=await f.service.execute(APP,BOT,req,plan.digest);assert.doesNotMatch(JSON.stringify(result),/private-remainder-before|private-remainder-after|private-creator-before|private-creator-after|secret-request-key/)}
 }
})

test("strict provider graphs refuse accessors and proxies without invoking evidence callbacks",async()=>{
 for(const scenario of ["event","roles","stage"]){const f=fixture();let callbacks=0
 if(scenario==="event")Object.defineProperty(f.state.event,"description",{get(){callbacks++;return null},enumerable:true})
 if(scenario==="roles")f.client.getGuildRoles=async()=>[Object.defineProperty({id:GUILD,permissions:f.state.permissions.toString(),position:0,managed:false,name:"Everyone"},"permissions",{get(){callbacks++;return "0"},enumerable:true})]
 if(scenario==="stage")f.state.stage=new Proxy(stage(),{getPrototypeOf(){callbacks++;return Object.prototype}})
 await assert.rejects(f.service.plan(APP,BOT,request()));assert.equal(callbacks,0);assert.equal(f.state.writes,0)}
})

test("pending and failed known-ID update records roundtrip through actual JSONL with null IDs",async()=>{
 const f=fixture();f.state.stage=stage();const req=request({action:"update",topic:"Updated"}),plan=await f.service.plan(APP,BOT,req)
 f.state.afterPending=()=>{f.state.permissions=P.VIEW_CHANNEL}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.stageInstanceId,STAGE);return true})
 assert.deepEqual(f.state.activities.map(row=>row.stageInstanceId),[null,null])
 const directory=await mkdtemp(join(tmpdir(),"stage-association-log-"))
 try{const path=join(directory,"activity.jsonl"),log=new JsonlActivityLog(path);for(const row of f.state.activities)await log.append(row);assert.equal((await log.list()).entries.length,2);assert.doesNotMatch(await readFile(path,"utf8"),/Updated|Reviewed linked|topic|remainder/)}finally{await rm(directory,{recursive:true,force:true})}
})

test("uncertain linked results share the legacy channel quarantine",async()=>{
 const {withStageInstanceChannelLock}=await import("../src/stage-instance-service.js")
 const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req);f.state.afterWrite=()=>{f.state.event.name="Forbidden"};await assert.rejects(f.service.execute(APP,BOT,req,plan.digest))
 let calls=0;await assert.rejects(withStageInstanceChannelLock(f.operations,CHANNEL,async()=>{calls++;return true},()=>new StageInstanceExecutionError("blocked",{status:"uncertain"})));assert.equal(calls,0)
})


test("runtime timestamp and correlation callbacks cannot expose private failure text",async()=>{
 for(const variant of ["id","clock"]){let clocks=0;const f=fixture(variant==="id"?{randomId:()=>{throw new Error("private-runtime-marker")}}:{clock:()=>{if(++clocks===3)throw new Error("private-runtime-marker");return new Date(NOW)}})
 const req=request(),plan=await f.service.plan(APP,BOT,req)
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.doesNotMatch(String(error),/private-runtime-marker/);assert.equal((error as any).cause,undefined);return true});assert.equal(f.state.writes,0);assert.equal(f.state.receipt,undefined)}
})

test("per-provider bounds do not become a smaller aggregate state or plan limit",async()=>{
 for(const field of ["description","name"]){const f=fixture();(f.state.event as any)[field]="x".repeat(150000)
 const req=request(),plan=await f.service.plan(APP,BOT,req),result=await f.service.execute(APP,BOT,req,plan.digest);assert.equal(result.status,"completed");assert.equal(f.state.writes,1)}
 const oversized=fixture();(oversized.state.event as any).description="x".repeat(270000);await assert.rejects(oversized.service.plan(APP,BOT,request()));assert.equal(oversized.state.writes,0)
})

test("pending audit failure finishes only a freshly re-proved own receipt",async()=>{
 for(const foreign of [false,true]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 f.state.afterPending=()=>{if(foreign)f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};throw new Error("private-pending-audit-marker")}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"blocked-audit-failed");assert.doesNotMatch(JSON.stringify(error),/private-pending-audit-marker/);return true})
 assert.equal(f.state.writes,0);assert.equal(f.state.finishes,foreign?0:1);assert.equal(f.state.receipt?.status,foreign?"pending":"failed");assert.equal(f.state.receipt?.activityId,foreign?"foreign-activity":"stage-association-activity")}
})

test("reserved and LAST receipt evidence rejects foreign unreadable or callback graphs",async()=>{
 for(const at of [1,2])for(const bad of ["foreign","accessor","proxy","throw"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req);let reads=0,callbacks=0
 f.state.afterPending=()=>{f.state.beforeGet=()=>{if(++reads!==at)return;if(bad==="foreign")f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};if(bad==="accessor")Object.defineProperty(f.state.receipt!,"status",{enumerable:true,get(){callbacks++;return "pending"}});if(bad==="proxy")f.state.receipt=new Proxy(f.state.receipt!,{getPrototypeOf(){callbacks++;return Object.prototype}});if(bad==="throw")throw new Error("private-receipt-marker")}}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.doesNotMatch(JSON.stringify(error),/private-receipt-marker/);return true});assert.equal(f.state.writes,0);assert.equal(f.state.finishes,0);assert.equal(callbacks,0)}
 const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req);f.state.afterPending=()=>{f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};f.policy.assertStageEventAssociationAllowed=()=>{throw new Error("private-policy-marker")}};await assert.rejects(f.service.execute(APP,BOT,req,plan.digest));assert.equal(f.state.finishes,0);assert.equal(f.state.writes,0)
})

test("malformed returned reservation does not authorize audit cleanup or mutation",async()=>{
 for(const bad of ["timestamp","extra","created"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req),reserve=f.operations.reserve
 f.operations.reserve=async value=>{const result=await reserve(value);if(bad==="timestamp")result.receipt.timestamp="2026-11-16T00:00:00.000Z";if(bad==="extra")(result.receipt as any).privateExtra="private-receipt-marker";if(bad==="created")result.created=false;return result}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest));assert.equal(f.state.writes,0);assert.equal(f.state.finishes,0);assert.equal(f.state.activities.length,0)}
})

test("audit failure cleanup re-proves the exact receipt after timestamp and method callbacks",async()=>{
 for(const bad of ["foreign","throw","callback"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 f.state.afterPending=()=>{if(bad==="foreign")f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"};if(bad==="throw")f.state.beforeGet=()=>{throw new Error("private-cleanup-read")};if(bad==="callback")f.state.beforeClock=()=>{f.state.receipt={...f.state.receipt!,activityId:"foreign-activity"}};throw new Error("private-audit-marker")}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"blocked-audit-failed");assert.doesNotMatch(JSON.stringify(error),/private-cleanup-read|private-audit-marker/);return true});assert.equal(f.state.writes,0);assert.equal(f.state.finishes,0)}
})

test("private options retain original cancellation and reject callback or substituted signals",async()=>{
 const f=fixture(),controller=new AbortController(),req=request(),plan=await f.service.plan(APP,BOT,req);let callbacks=0
 f.state.afterPending=()=>{controller.abort(new Proxy(new Error("private-abort-marker"),{getPrototypeOf(){callbacks++;return Error.prototype},get(){callbacks++;return "private"}}))}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest,{signal:controller.signal}),error=>{assert.doesNotMatch(JSON.stringify(error),/private-abort-marker/);return true});assert.equal(callbacks,0);assert.equal(f.state.writes,0)
 const other=fixture(),signal=new AbortController(),app=other.client.getCurrentApplication
 other.client.getCurrentApplication=async(options?:any)=>{assert.equal(Reflect.set(options,"signal",new AbortController().signal),false);signal.abort();return app()}
 await assert.rejects(other.service.plan(APP,BOT,request(),{signal:signal.signal}));assert.deepEqual(other.state.reads,["app"])
})

test("configured pins and local scope gates refuse before identity or event reads",async()=>{
 const wrong=fixture({expectedApplicationId:"101"});await assert.rejects(wrong.service.plan(APP,BOT,request()));assert.equal(wrong.state.reads.length,0)
 const scope=fixture();scope.policy.assertStageEventAssociationAllowed=()=>{throw new Error("private-scope-marker")};await assert.rejects(scope.service.plan(APP,BOT,request()),error=>{assert.doesNotMatch(String(error),/private-scope-marker/);return true});assert.equal(scope.state.reads.length,0)
 const unsupported=fixture();(unsupported.client as any).createAssociatedStageInstance=undefined;await assert.rejects(unsupported.service.plan(APP,BOT,request()));assert.equal(unsupported.state.reads.length,0)
})

test("captured intent cannot be changed by audit or options callbacks",async()=>{
 const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 f.state.afterPending=()=>{(req as any).topic="Unreviewed";(req as any).scheduledEventId="501";(req as any).operationKey="unreviewed-operation-key"}
 const result=await f.service.execute(APP,BOT,req,plan.digest);assert.equal(result.status,"completed");assert.equal(result.observed?.topic,"Event");assert.equal(result.scheduledEventId,EVENT)
})

test("strict absence codes and the final Stage observation cannot be replaced by convenient evidence",async()=>{
 const invalid=fixture();invalid.client.getStageInstanceForAssociation=async()=>({kind:"absent",status:404,code:10003} as never);await assert.rejects(invalid.service.plan(APP,BOT,request()));assert.equal(invalid.state.writes,0)
 const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req),read=f.client.getStageInstanceForAssociation;let postReads=0
 f.client.getStageInstanceForAssociation=async()=>{if(f.state.writes&&++postReads===2)f.state.stage!.topic="Drift";return read()}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{assert.equal((error as any).result.status,"uncertain");assert.equal((error as any).result.stageInstanceId,STAGE);return true});assert.equal(f.state.writes,1)
})

test("completion record and terminal audit failures preserve their standard qualified boundary",async()=>{
 for(const failure of ["receipt","activity"]){const f=fixture(),req=request(),plan=await f.service.plan(APP,BOT,req)
 if(failure==="receipt"){const finish=f.operations.finish;f.operations.finish=async row=>{await finish(row);throw new Error("private-terminal-marker")}}
 else f.state.afterActivity=row=>{if(row.status==="completed")throw new Error("private-terminal-marker")}
 await assert.rejects(f.service.execute(APP,BOT,req,plan.digest),error=>{const result=(error as any).result;assert.equal(result.status,failure==="receipt"?"completed-operation-record-failed":"completed-audit-failed");assert.equal(result.stageInstanceId,STAGE);assert.equal(result.responseMatched,true);assert.doesNotMatch(JSON.stringify(error),/private-terminal-marker/);return true});assert.equal(f.state.writes,1);assert.equal(f.state.receipt?.status,"completed")}
})
