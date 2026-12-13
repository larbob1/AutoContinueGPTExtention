"use strict";
const assert=require("node:assert/strict");
const {createRuntime}=require("../runtime.js");
const {createStore}=require("../store.js");
async function fixture(){
 const disk={},id="tab";let fault=null,calls=0,mode="success";
 const copy=x=>JSON.parse(JSON.stringify(x));
 const storage={async get(k){return {[k]:disk[k]===undefined?undefined:copy(disk[k])}},async set(value){
  const f=fault;fault=null;if(f==="before")throw Error("write rejected");
  Object.assign(disk,copy(value));if(f==="after")throw Error("acknowledgement lost");
 }};
 const store=createStore({storage,makeId:()=>"lease",clock:()=>1000});
 let record=await store.saveSettings(id,0,{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false});
 record=await store.arm(id,record.revision);
 const runtime=createRuntime({id,store,clock:()=>1000,
  observe:()=>({guardToken:"same",pageId:"p",busy:false}),
  decide:s=>s.phase==="verify"?{action:"wait",state:s}:{action:"send-repeat",state:{...s,phase:"verify",deadline:20000,expectedKind:"repeat",operationPage:"p"}},
  prepareIntent:()=>({intentConversation:"/c/one",intentUser:"u",intentAssistant:"a"}),
  execute(){calls++;if(mode==="uncertain")throw Error("unknown effect");if(mode==="rollback-failure"){fault="before";return false}return true}
 });
 return {runtime,store,id,fault:v=>fault=v,mode:v=>mode=v,calls:()=>calls,phase:async()=> (await store.read(id)).checkpoint?.state.phase};
}
(async()=>{
 let f=await fixture();f.fault("after");assert.equal(await f.runtime.tick(),false);assert.equal(await f.phase(),"verify");assert.equal(f.calls(),0);
 await f.runtime.tick();assert.equal(await f.phase(),"idle");assert.equal(f.calls(),0);
 await f.runtime.tick();assert.equal(await f.phase(),"verify");assert.equal(f.calls(),1);
 f=await fixture();f.mode("rollback-failure");assert.equal(await f.runtime.tick(),false);assert.equal(await f.phase(),"verify");assert.equal(f.calls(),1);
 await f.runtime.tick();assert.equal(await f.phase(),"idle");assert.equal(f.calls(),1);
 f.mode("success");await f.runtime.tick();assert.equal(f.calls(),2);
 f=await fixture();f.mode("uncertain");await f.runtime.tick();await f.runtime.tick();assert.equal(await f.phase(),"verify");assert.equal(f.calls(),1);
 f=await fixture();f.fault("after");await f.runtime.tick();await f.runtime.stop();await f.runtime.tick();assert.equal((await f.store.read(f.id)).enabled,false);assert.equal(f.calls(),0);
 console.log("Four production-store recovery scenarios passed: lost acknowledgement, failed rollback, ambiguous effect, explicit Stop");
})().catch(error=>{console.error(error);process.exitCode=1});
