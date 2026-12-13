"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createStore}=require("../store.js");
const {createPageActions}=require("../page-actions.js");
const {classifyPage}=require("../page-observer.js");
const {decide}=require("../core.js");

const legacyKey="agentPresets:v1",newKey="autocontinue:v1:library";
function storageFixture(initial={},lostAck=false){
 const data=structuredClone(initial),reads=[],writes=[];
 const store=createStore({storage:{
  async get(key){reads.push(key);return {[key]:structuredClone(data[key])}},
  async set(patch){writes.push(structuredClone(patch));Object.assign(data,structuredClone(patch));if(lostAck){lostAck=false;throw Error("ack lost")}}
 },makeId:()=>"new-id"});
 return {data,reads,writes,store};
}
const legacy={revision:7,items:[{id:"old",label:"Example",prompt:"line 1\nline 2"}]};
test("legacy preset conversion is serialized, lossless and non-arming",async()=>{
 const f=storageFixture({[legacyKey]:legacy,"armedRun:v1:tab:1":{enabled:true}});
 const [a,b]=await Promise.all([f.store.listPresets(),f.store.listPresets()]);
 assert.deepEqual(a,{revision:0,items:[{id:"old",name:"Example",prompt:"line 1\nline 2"}]});
 assert.deepEqual(a,b);assert.equal(f.writes.length,1);
 assert.deepEqual(f.data[legacyKey],legacy);
 assert.deepEqual([...new Set(f.reads)].sort(),[legacyKey,newKey].sort());
 assert.deepEqual(Object.keys(f.writes[0]),[newKey]);
 assert.equal((await f.store.read("tab-1")).enabled,false);
});
test("existing empty library is authoritative and deleted presets stay deleted",async()=>{
 const f=storageFixture({[legacyKey]:legacy,[newKey]:{revision:5,items:[]}});
 assert.deepEqual(await f.store.listPresets(),{revision:5,items:[]});
 assert.equal(f.writes.length,0);assert.deepEqual(f.reads,[newKey]);
 const g=storageFixture({[legacyKey]:legacy});
 await g.store.listPresets();await g.store.deletePreset(0,"old");
 assert.deepEqual(await g.store.listPresets(),{revision:1,items:[]});
});
test("invalid legacy library is not partially migrated or erased",async()=>{
 for(const old of [{revision:-1,items:[]},{revision:0,items:[...legacy.items,{id:"other",label:"example",prompt:"other"}]},{revision:0,items:[...legacy.items,{...legacy.items[0],label:"Other"}]},{revision:0,items:[{id:"a",label:"bad",prompt:" "}]}]){
  const f=storageFixture({[legacyKey]:old});
  await assert.rejects(f.store.listPresets());
  assert.deepEqual(f.data[legacyKey],old);assert.equal(f.data[newKey],undefined);
 }
});
test("lost write acknowledgement does not replay migration",async()=>{
 const f=storageFixture({[legacyKey]:legacy},true);
 await assert.rejects(f.store.listPresets());
 assert.equal((await f.store.listPresets()).items.length,1);
 assert.equal(f.writes.length,1);assert.deepEqual(f.data[legacyKey],legacy);
});
test("absent and empty legacy storage stay safe",async()=>{
 const f=storageFixture();assert.deepEqual(await f.store.listPresets(),{revision:0,items:[]});assert.equal(f.writes.length,0);
 const g=storageFixture({[legacyKey]:{revision:2,items:[]}});
 assert.deepEqual(await g.store.listPresets(),{revision:0,items:[]});assert.equal(g.writes.length,1);
});
const settings={enabled:true,startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
const idle={...settings,phase:"idle"},prep={...settings,phase:"prepare",expectedKind:"start",operationPage:"home"};
const verify={...prep,phase:"verify",attempts:1};
const recover={...settings,phase:"recover",recoveryPage:"home",recoveryAttempts:1,retryAt:15000,deadline:1200000};
function actionFixture(extra={}){
 let now=0,navResult=true;
 const raw={supported:true,authenticated:true,online:true,pageId:"home",documentId:"doc",composerKey:"editor",composerKnown:true,pageLoaded:true,turnsKnown:true,turns:[],blankRoute:true,generating:false,completionMarker:false,draftText:"",sendEnabled:false,attachment:false,usageLimited:false,manualInteraction:false,error:false,contextFull:false,navigationAllowed:true,navigationTarget:"/",sendRejectionKeys:[],...extra};
 const calls=[];
 const actions=createPageActions({read:()=>structuredClone(raw),classify:classifyPage,clock:()=>now,effects:{
  insert(p){raw.draftText=p;raw.sendEnabled=true;return true},
  send(){calls.push("send");return true},
  navigate(){calls.push("navigate");return navResult}
 }});
 const run=(action,prior,next=prior)=>actions.execute(action,{prior,next,settings:prior,before:actions.observe(prior)});
 return {actions,raw,calls,run,advance:ms=>now+=ms,rejectNavigation:()=>navResult="rejected"};
}
function submitted(extra={}){
 const f=actionFixture(extra);assert.equal(f.run("insert-start",idle,prep),true);
 assert.equal(f.run("send-start",prep,verify),true);return f;
}
test("fresh scoped candidate is correlated only with the exact owned submission",()=>{
 const f=submitted({sendRejectionKeys:["old"]});
 assert.equal(f.actions.observe(verify).definiteSendFailure,false);
 f.raw.sendRejectionKeys=["old","fresh"];
 assert.equal(f.actions.observe(verify).definiteSendFailure,true);
 assert.equal(f.run("retry-send",verify,{...verify,attempts:2}),true);
 assert.equal(f.actions.observe(verify).definiteSendFailure,false);
 assert.deepEqual(f.calls,["send","send"]);
});
test("temporary unknown idle state retains correlation but cannot authorize a retry",()=>{
 const f=submitted();
 f.raw.sendRejectionKeys=["fresh"];f.raw.generating=undefined;f.raw.sendEnabled=false;
 assert.equal(f.actions.observe(verify).definiteSendFailure,false);
 f.advance(3000);f.raw.generating=false;f.raw.sendEnabled=true;
 assert.equal(f.actions.observe(verify).definiteSendFailure,true);
});
test("generic errors, silence, changed state and expired evidence never establish rejection",()=>{
 const f=submitted();assert.equal(f.actions.observe(verify).definiteSendFailure,false);
 f.raw.error=true;assert.equal(f.actions.observe(verify).definiteSendFailure,false);
 for(const mutate of [
  f=>{f.raw.draftText="different"},
  f=>{f.raw.pageId="other"},
  f=>{f.raw.turns=[{role:"user",id:"new",text:"start"}]},
  f=>{f.raw.generating=true},
  f=>{f.raw.usageLimited=true},
  f=>{f.raw.attachment=true},
  f=>{f.actions.invalidate(verify)},
  f=>{f.advance(30001)}
 ]){
  const g=submitted();mutate(g);g.raw.sendRejectionKeys=["fresh"];
  assert.equal(g.actions.observe(verify).definiteSendFailure,false);
 }
});
test("navigation evidence distinguishes synchronous rejection from uncertainty",()=>{
 const f=actionFixture();assert.equal(f.run("new-chat",idle,recover),true);
 assert.equal(f.actions.observe(recover).recoveryFailed,false);
 const g=actionFixture();g.rejectNavigation();assert.equal(g.run("new-chat",idle,recover),true);
 assert.equal(g.actions.observe(recover).recoveryFailed,true);
 g.raw.documentId="other";assert.equal(g.actions.observe(recover).recoveryFailed,false);
 const h=actionFixture();h.rejectNavigation();h.run("new-chat",idle,recover);
 h.actions.invalidate(recover);assert.equal(h.actions.observe(recover).recoveryFailed,false);
});
test("navigation retry budget is finite",()=>{
 const state={...recover,recoveryAttempts:5,stableKey:"recovery-failed:home",stableSince:15000,stableAt:16000};
 const obs={online:true,supported:true,authenticated:true,ready:true,pageId:"home",busy:false,recoveryFailed:true};
 const result=decide(state,obs,17000);
 assert.equal(result.action,"wait");assert.match(result.reason,/budget exhausted/);
});
