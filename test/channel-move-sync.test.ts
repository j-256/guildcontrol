import assert from "node:assert/strict"
import test from "node:test"
import { DISCORD_PERMISSIONS as P } from "../src/permissions.js"
import { GatewayChannelLayoutStore, type GatewayChannelLayoutSnapshot, type GatewayChannelLayoutSource } from "../src/gateway-channel-layout.js"

async function helper() { const module = await import("../src/channel-move-sync.js").catch(() => null); assert.ok(module, "contained move-sync helper must exist"); return module }
const GUILD = "100", CHILD = "200", SOURCE = "300", DEST = "400"
function raw(type = 0, id = CHILD, parent: string | null = SOURCE) { return { id, guild_id: GUILD, type, parent_id: parent, position: 4, flags: 0, name: "untrusted channel", permission_overwrites: [{ id: GUILD, type: 0, allow: P.VIEW_CHANNEL.toString(), deny: "0" }], last_message_id: "999", unknown: { private: "private-state" } } }
function baseline(): GatewayChannelLayoutSnapshot { return { guildId: GUILD, state: "ready", complete: true, reason: null, revision: 5, schemaVersion: 1, updatedAt: "2026-11-17T00:00:00.000Z", channels: [{channelId:CHILD,type:0,parentChannelId:SOURCE,position:4,obfuscated:false},{channelId:SOURCE,type:4,parentChannelId:null,position:0,obfuscated:false},{channelId:DEST,type:4,parentChannelId:null,position:1,obfuscated:false},{channelId:"500",type:99,parentChannelId:DEST,position:8,obfuscated:true}] } }
function source() {
  let state = baseline(), reads = 0, listeners = new Set<(id:string)=>void>(), beforeRead: (()=>void) | null = null, cleanup: (()=>void) | null = null
  const api = { layoutEnabled:true, getChannelLayout(_id:string) { reads++; beforeRead?.(); return state }, getChannelLayoutStatus(){return {} as never}, subscribeChannelLayouts(fn:(id:string)=>void){listeners.add(fn);return()=>{listeners.delete(fn);cleanup?.()}} } satisfies GatewayChannelLayoutSource
  return {api,get state(){return state},set state(value){state=value},get reads(){return reads},get listeners(){return listeners.size},set beforeRead(value:(()=>void)|null){beforeRead=value},set cleanup(value:(()=>void)|null){cleanup=value},emit(next:GatewayChannelLayoutSnapshot){state=next;for(const fn of listeners)fn(GUILD)}}
}
function moved(revision=6) { const value=baseline();value.revision=revision;value.updatedAt="2026-11-17T00:00:01.000Z";value.channels=value.channels.map(row=>row.channelId===CHILD?{...row,parentChannelId:DEST}:row);return value }

test("move-sync closed capture and canonical policy reject callbacks ambiguity and every row bound", async()=>{
 const h=await helper();let callbacks=0
 for(const value of [new Proxy({}, {ownKeys(){callbacks++;return []}}),Object.defineProperty({},"id",{enumerable:true,get(){callbacks++;return CHILD}}),Object.create({id:CHILD}),[,],{x:-0},{x:undefined}])assert.throws(()=>h.captureChannelMoveSyncData(value))
 const row={id:GUILD,type:0,allow:P.VIEW_CHANNEL.toString(),deny:"0"}
 assert.deepEqual(h.canonicalChannelMoveSyncOverwrites([row]),[row])
 for(const bad of [[row,{...row,type:1}],[{...row,allow:"01024"}],[{...row,deny:row.allow}],[{...row,allow:P.ADMINISTRATOR.toString()}],[{...row,allow:(1n<<63n).toString()}],[{...row,type:2}],[{...row,extra:true}],[,]])assert.throws(()=>h.canonicalChannelMoveSyncOverwrites(bad))
 assert.equal(h.canonicalChannelMoveSyncOverwrites(Array.from({length:100},(_,i)=>({...row,id:String(i+1)}))).length,100)
 assert.throws(()=>h.canonicalChannelMoveSyncOverwrites(Array.from({length:101},(_,i)=>({...row,id:String(i+1)}))))
 assert.equal(callbacks,0)
})

test("move-sync channel management preserves every stable unknown and permits only the explicit parent policy pair",async()=>{
 const h=await helper()
 for(const type of [0,2,5,13,15,16]){
  const before=h.snapshotChannelMoveSyncChannel(raw(type),GUILD,CHILD,"child"),afterRaw=raw(type);afterRaw.parent_id=DEST;afterRaw.permission_overwrites=[];afterRaw.last_message_id="998"
  const after=h.snapshotChannelMoveSyncChannel(afterRaw,GUILD,CHILD,"child")
  assert.equal(Object.hasOwn(before.raw,"last_message_id"),false);assert.equal(before.unknownFieldCount,1);assert.equal(before.excludedVolatileFieldCount,1)
  assert.doesNotThrow(()=>h.assertChannelMoveSyncManagement(before,after,{allowParentAndPolicyChange:true,expectedParentId:DEST,expectedOverwrites:[]}))
  assert.throws(()=>h.assertChannelMoveSyncManagement(before,after))
  for(const field of ["position","name","unknown"]){const changed=structuredClone(afterRaw) as any;changed[field]=field==="position"?5:field==="unknown"?{private:"different"}:"changed";assert.throws(()=>h.assertChannelMoveSyncManagement(before,h.snapshotChannelMoveSyncChannel(changed,GUILD,CHILD,"child"),{allowParentAndPolicyChange:true,expectedParentId:DEST,expectedOverwrites:[]}))}
 }
 for(const bad of [raw(4),raw(14),{...raw(),flags:1<<17},{...raw(),parent_id:undefined},{...raw(),permission_overwrites:null},{...raw(),guild_id:"999"}])assert.throws(()=>h.snapshotChannelMoveSyncChannel(bad,GUILD,CHILD,"child"))
 assert.equal(h.snapshotChannelMoveSyncChannel(raw(4,DEST,null),GUILD,DEST,"category").raw.id,DEST)
})

test("move-sync overwrite diffs expose dropped denies added allows and exact changed member targets",async()=>{
 const h=await helper(),before=[{id:"600",type:1,allow:"0",deny:P.VIEW_CHANNEL.toString()},{id:GUILD,type:0,allow:P.VIEW_CHANNEL.toString(),deny:"0"}],after=[{id:GUILD,type:0,allow:(P.VIEW_CHANNEL|P.SEND_MESSAGES).toString(),deny:"0"}]
 const diff=h.diffChannelMoveSyncOverwrites(before,after)
 assert.deepEqual(diff.changedMemberIds,["600"]);assert.equal(diff.changes.length,2);assert.deepEqual(diff.changes[0]!.allowAdded,["SEND_MESSAGES"]);assert.deepEqual(diff.changes[1]!.denyRemoved,["VIEW_CHANNEL"])
 assert.throws(()=>h.diffChannelMoveSyncOverwrites([{...before[0]!,type:0}],before))
})

test("move-sync complete layout and capacity include opaque survivors without leaking their metadata",async()=>{
 const h=await helper(),layout=h.strictChannelMoveSyncLayout(baseline(),GUILD),cap=h.channelMoveSyncCapacity(layout,CHILD,DEST)
 assert.equal(cap.sourceChildrenBefore,1);assert.equal(cap.sourceChildrenAfter,0);assert.equal(cap.destinationChildrenBefore,1);assert.equal(cap.destinationChildrenAfter,2)
 assert.deepEqual(h.expectedChannelMoveSyncTopology(layout,CHILD,DEST).channels,moved().channels)
 const full=baseline();full.channels=[...full.channels,...Array.from({length:49},(_,i)=>({channelId:String(700+i),type:99,parentChannelId:DEST,position:i,obfuscated:true}))]
 assert.throws(()=>h.channelMoveSyncCapacity(full,CHILD,DEST))
 const list=[raw(),{...raw(4,SOURCE,null),position:0},{...raw(4,DEST,null),position:1}]
 const sourceApi={...source().api,getChannelLayout:()=>baseline()}
 const evidence=await h.collectChannelMoveSyncEvidence(GUILD,sourceApi,async()=>list)
 assert.equal(evidence.view.httpMode,"visibility-bounded");assert.equal(evidence.view.obfuscatedChannelCount,1);assert.equal(evidence.channels.some(row=>row.id==="500"),false)
 let callbacks=0;assert.throws(()=>h.strictChannelMoveSyncLayout(new Proxy(baseline(),{ownKeys(){callbacks++;return []}}),GUILD));assert.equal(callbacks,0)
})

test("move-sync sticky watch has pure LAST assertion and exact newer match followed by final HTTP assertion",async()=>{
 const h=await helper(),s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50)
 assert.equal(s.listeners,1);watch.arm();const reads=s.reads;watch.assertBeforeDispatch();assert.equal(s.reads,reads)
 s.emit(moved());assert.throws(()=>watch.assertBeforeDispatch());const observed=await watch.wait();assert.equal(observed.revision,6);watch.assertCurrent(observed);watch.close();watch.close();assert.equal(s.listeners,0)
})

test("move-sync watch retains transient failure revision loss same-revision mutation and revert",async()=>{
 const h=await helper()
 for(const mode of ["unavailable","gap","same-revision","unarmed","revert","position","survivor"]){const s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},10);if(mode!=="unarmed")watch.arm();const bad=mode==="same-revision"?moved(5):mode==="gap"?moved(7):moved();if(mode==="unavailable"){bad.state="unavailable";bad.complete=false;bad.reason="guild-unavailable"}if(mode==="position")bad.channels=bad.channels.map(row=>row.channelId===CHILD?{...row,position:9}:row);if(mode==="survivor")bad.channels=bad.channels.filter(row=>row.channelId!=="500");s.emit(bad);if(mode==="revert")s.emit({...baseline(),revision:7});s.emit(moved(8));assert.throws(()=>watch.assertBeforeDispatch(),mode);await assert.rejects(watch.wait(),mode);watch.close()}
})

test("move-sync watch catches reentrant source callbacks and raw observation getters before validation",async()=>{
 const h=await helper()
 const s=source();let callbacks=0;s.beforeRead=()=>{s.beforeRead=null;s.emit(moved())};assert.throws(()=>new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},10));assert.equal(s.listeners,0)
 const t=source(),watch=new h.ChannelMoveSyncWatch(t.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},10);watch.arm();const bad=Object.defineProperty(moved(),"channels",{enumerable:true,get(){callbacks++;return []}});t.emit(bad);await assert.rejects(watch.wait());watch.close();assert.equal(callbacks,0)
})

test("move-sync wait is bounded native abortable and idempotent cleanup never overrides an earlier failure",async()=>{
 const h=await helper(),s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},5);watch.arm();await assert.rejects(watch.wait());assert.throws(()=>watch.assertBeforeDispatch());watch.close()
 const t=source(),other=new h.ChannelMoveSyncWatch(t.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50);other.arm();const controller=new AbortController(),wait=other.wait(controller.signal);controller.abort();await assert.rejects(wait);other.close()
 const u=source(),cleanup=new h.ChannelMoveSyncWatch(u.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50);u.cleanup=()=>{throw new Error("private unsubscribe")};assert.throws(()=>cleanup.close(),error=>{assert.doesNotMatch(String(error),/private/);return true});assert.doesNotThrow(()=>cleanup.close())
})

test("move-sync all exported layout helpers and channel kind reject hostile raw selectors before callbacks",async()=>{
 const h=await helper();let callbacks=0
 const evil=Object.defineProperty({...baseline()},"guildId",{enumerable:true,get(){callbacks++;return GUILD}})
 assert.throws(()=>h.channelMoveSyncCapacity(evil,CHILD,DEST))
 assert.throws(()=>h.expectedChannelMoveSyncTopology(evil,CHILD,DEST))
 assert.throws(()=>h.snapshotChannelMoveSyncChannel(raw(14),GUILD,CHILD,"bogus" as never))
 assert.throws(()=>h.captureChannelMoveSyncData({["\ud800"]:true}))
 assert.equal(callbacks,0)
})

test("move-sync capture enforces independent byte node depth key and dense array ceilings",async()=>{
 const h=await helper(),limit=h.CHANNEL_MOVE_SYNC_LIMITS
 assert.equal(h.captureChannelMoveSyncData({x:"a".repeat(limit.bytes-8)}).x.length,limit.bytes-8)
 assert.throws(()=>h.captureChannelMoveSyncData({x:"a".repeat(limit.bytes-7)}))
 const allowed=Object.fromEntries(Array.from({length:limit.keys},(_,i)=>[String(i),true]));assert.deepEqual(h.captureChannelMoveSyncData(allowed),allowed);assert.throws(()=>h.captureChannelMoveSyncData({...allowed,extra:true}))
 assert.equal(h.captureChannelMoveSyncData(Array(limit.array).fill(null)).length,limit.array);assert.throws(()=>h.captureChannelMoveSyncData(Array(limit.array+1).fill(null)))
 let depth:any=null;for(let i=0;i<limit.depth;i++)depth={x:depth};assert.doesNotThrow(()=>h.captureChannelMoveSyncData(depth));assert.throws(()=>h.captureChannelMoveSyncData({x:depth}))
 const grid=Array.from({length:1000},()=>Array(523).fill(null));grid[0]=Array(810).fill(null);assert.doesNotThrow(()=>h.captureChannelMoveSyncData(grid));grid[0]!.push(null);assert.throws(()=>h.captureChannelMoveSyncData(grid))
})

test("move-sync actual Gateway store reentrant invalidation cannot be hidden by a later healthy expected baseline",async()=>{
 const h=await helper(),store=new GatewayChannelLayoutStore({enabled:true,guildIds:new Set([GUILD]),clock:()=>new Date("2026-11-17T00:00:00.000Z")})
 const wire=(layout:GatewayChannelLayoutSnapshot)=>layout.channels.map(row=>({id:row.channelId,guild_id:GUILD,parent_id:row.parentChannelId,type:row.type,position:row.position,flags:row.obfuscated?1<<17:0}))
 store.ingestDispatch("GUILD_CREATE",{id:GUILD,channels:wire(baseline())})
 let nested=false
 const other=store.subscribeChannelLayouts(()=>{if(nested)return;nested=true;store.invalidateForContinuityGap();store.ingestDispatch("GUILD_CREATE",{id:GUILD,channels:wire(moved())})})
 const initial=store.getChannelLayout(GUILD),watch=new h.ChannelMoveSyncWatch(store,initial,{channelId:CHILD,destinationCategoryId:DEST},20)
 watch.arm();store.ingestDispatch("CHANNEL_UPDATE",wire(moved()).find(row=>row.id===CHILD))
 assert.equal(store.getChannelLayout(GUILD).state,"ready");await assert.rejects(watch.wait());assert.throws(()=>watch.assertCurrent());watch.close();other()
})

test("move-sync final source check detects silent revert and close wakes outstanding waiters",async()=>{
 const h=await helper(),s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50)
 watch.arm();s.emit(moved());await watch.wait();s.state={...baseline(),revision:7,updatedAt:"2026-11-17T00:00:02.000Z"};assert.throws(()=>watch.assertCurrent());watch.close()
 const t=source(),other=new h.ChannelMoveSyncWatch(t.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50);other.arm();const waiter=other.wait();other.close();await assert.rejects(waiter);assert.equal(t.listeners,0)
 const u=source(),same=baseline();same.channels=same.channels.map(row=>row.channelId===CHILD?{...row,parentChannelId:DEST}:row);u.state=same
 const policyOnly=new h.ChannelMoveSyncWatch(u.api,same,{channelId:CHILD,destinationCategoryId:DEST},50);policyOnly.arm();u.emit({...same,revision:6,updatedAt:"2026-11-17T00:00:01.000Z"});assert.equal((await policyOnly.wait()).revision,6);policyOnly.close()
})

test("move-sync layout adapter sanitizes source failures without leaking private causes",async()=>{
 const h=await helper(),s=source();s.beforeRead=()=>{throw new Error("private source text")}
 const adapter=h.channelMoveSyncLayoutSource(s.api)
 assert.throws(()=>adapter.getChannelLayout(GUILD),error=>{assert.equal((error as Error).cause,undefined);assert.doesNotMatch(String(error),/private source/);return true})
})

test("move-sync HTTP complete hidden and unsupported records expose only modeled visible metadata",async()=>{
 const h=await helper(),layout=baseline(),base=[raw(),{...raw(4,SOURCE,null),position:0},{...raw(4,DEST,null),position:1}]
 const hidden={...raw(99,"500",DEST),position:8,name:"opaque-private-name",topic:"opaque-private-topic"}
 const legacy=await h.collectChannelMoveSyncEvidence(GUILD,{...source().api,getChannelLayout:()=>layout},async()=>[...base,hidden])
 assert.equal(legacy.view.httpMode,"complete");assert.doesNotMatch(JSON.stringify(legacy.channels),/opaque-private/)
 const visible={...layout,channels:layout.channels.map(row=>row.channelId==="500"?{...row,obfuscated:false}:row)}
 const future=await h.collectChannelMoveSyncEvidence(GUILD,{...source().api,getChannelLayout:()=>visible},async()=>[...base,hidden])
 assert.doesNotMatch(JSON.stringify(future.channels),/opaque-private/)
 const row=future.channels.find(row=>row.id==="500")!;assert.equal(Object.hasOwn(row,"name"),false)
 await assert.rejects(h.collectChannelMoveSyncEvidence(GUILD,{...source().api,getChannelLayout:()=>layout},async()=>[{...base[0]!,flags:1<<17},base[1]!,base[2]!]))
})

test("move-sync snapshot comparison refuses forged coverage raw volatile data and accessor options",async()=>{
 const h=await helper(),before=h.snapshotChannelMoveSyncChannel(raw(),GUILD,CHILD,"child");let callbacks=0
 const count=structuredClone(before);count.unknownFieldCount=0;assert.throws(()=>h.assertChannelMoveSyncManagement(count,before))
 const leaked=structuredClone(before);(leaked.raw as any).last_message_id="123";assert.throws(()=>h.assertChannelMoveSyncManagement(leaked,before))
 const options=Object.defineProperty({allowParentAndPolicyChange:true,expectedParentId:DEST},"expectedOverwrites",{enumerable:true,get(){callbacks++;return []}})
 assert.throws(()=>h.assertChannelMoveSyncManagement(before,before,options as never));assert.equal(callbacks,0)
 const layout=baseline();layout.channels=layout.channels.map(row=>row.channelId===CHILD?{...row,parentChannelId:DEST}:row)
 layout.channels=[...layout.channels,...Array.from({length:48},(_,i)=>({channelId:String(700+i),type:99,parentChannelId:DEST,position:i,obfuscated:true}))]
 const cap=h.channelMoveSyncCapacity(layout,CHILD,DEST);assert.equal(cap.destinationChildrenBefore,50);assert.equal(cap.destinationChildrenAfter,50)
})

test("move-sync already-aborted wait poisons the request-bound watch without a later reset",async()=>{
 const h=await helper(),s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50)
 watch.arm();const controller=new AbortController();controller.abort();await assert.rejects(watch.wait(controller.signal));assert.throws(()=>watch.assertBeforeDispatch());s.emit(moved());await assert.rejects(watch.wait());watch.close()
})

test("move-sync exported collector never reflects raw provider callback failures",async()=>{
 const h=await helper(),s=source();let callbacks=0
 for(const thrown of [new Error("private-provider-read-marker"),new Proxy(new Error("private-proxy-marker"),{getPrototypeOf(){callbacks++;return Error.prototype},get(){callbacks++;return "private"}})])await assert.rejects(h.collectChannelMoveSyncEvidence(GUILD,s.api,async()=>{throw thrown}),error=>{assert.equal((error as Error).cause,undefined);assert.equal((error as any).reasonCode,"layout");assert.doesNotMatch(String(error),/private/);return true})
 assert.equal(callbacks,0)
})

test("move-sync final optional proof is captured before configured source callbacks",async()=>{
 const h=await helper(),s=source(),watch=new h.ChannelMoveSyncWatch(s.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50)
 watch.arm();s.emit(moved());await watch.wait();const wrong=moved();wrong.channels=wrong.channels.map(row=>row.channelId===CHILD?{...row,position:9}:row)
 s.beforeRead=()=>{wrong.channels=wrong.channels.map(row=>row.channelId===CHILD?{...row,position:4}:row)}
 assert.throws(()=>watch.assertCurrent(wrong));watch.close()
 const t=source(),other=new h.ChannelMoveSyncWatch(t.api,baseline(),{channelId:CHILD,destinationCategoryId:DEST},50);other.arm();t.emit(moved());await other.wait();let sourceCallbacks=0;t.beforeRead=()=>{sourceCallbacks++}
 const malformed=Object.defineProperty(moved(),"position",{enumerable:true,get(){assert.fail("getter")}})
 assert.throws(()=>other.assertCurrent(malformed));assert.equal(sourceCallbacks,0);other.close()
})
