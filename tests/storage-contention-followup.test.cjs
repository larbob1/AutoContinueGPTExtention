"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createActionScheduler}=require("../action-scheduler.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createStore}=require("../store.js");
const {createPageActions}=require("../page-actions.js");
const {classifyPage}=require("../page-observer.js");
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve()};
test("stalled shared write declines fresh reservations without issuing another mutation",async()=>{
 let now=1000,writes=0;const disk={},logs=[],gate=deferred(),started=deferred();
 const s=createActionScheduler({clock:()=>now,report:s=>logs.push(s),storage:{
  get:async k=>({[k]:structuredClone(disk[k])}),
  set:async v=>{writes++;if(writes===1){started.resolve();await gate.promise}Object.assign(disk,structuredClone(v))}
 }});
 const pending=s.acquire("first");await started.promise;now=9000;
 assert.equal(await s.acquire("second"),null);
 assert.equal(await s.acquire("third"),null);
 assert.equal(writes,1);assert.equal(logs.length,1);
 gate.resolve();assert.equal(await pending,null);
 assert.ok(await s.acquire("second"));assert.equal(writes,2);
});
test("durable disabling proceeds while session-token revocation remains pending",async()=>{
 let seq=0,hold=false;const disk={},ids={},tokens={},gate=deferred(),started=deferred();
 const makeId=()=>"id-"+(++seq);
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,structuredClone(v))},makeId});
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{ids[i]=v}},storage:{session:{
  get:async k=>({[k]:tokens[k]}),
  set:async v=>{if(hold&&Object.values(v).includes(null)){hold=false;started.resolve();await gate.promise}Object.assign(tokens,v)}
 }}};
 const b=createFirefoxBridge({api,store,makeId});
 const call=(type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:1,url:"https://chatgpt.com/"}});
 const r=await call("saveSettings",{revision:0,value:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false}});
 const active=await call("arm",{revision:r.revision});
 hold=true;let acknowledged=false;
 const stopping=call("stop").then(v=>{acknowledged=true;return v});
 await started.promise;await flush();
 assert.equal((await store.read(ids[1])).enabled,false);
 assert.equal(acknowledged,false);
 await assert.rejects(call("arm",{revision:active.revision}));
 gate.resolve();assert.equal((await stopping).enabled,false);
 assert.equal(tokens["autocontinue-live-lease-v1:"+ids[1]],null);
});
test("long transcript guard ignores inactive history, but detects changes to the current turn",()=>{
 const prior={phase:"idle",startingPrompt:"start",repeatingPrompt:"next"};
 const raw={supported:true,authenticated:true,online:true,pageId:"p",documentId:"d",composerKey:"e",composerKnown:true,pageLoaded:true,turnsKnown:true,turns:[{role:"user",id:"old-u",text:"old question"},{role:"assistant",id:"old-a",text:"old answer"},{role:"user",id:"u",text:"question"},{role:"assistant",id:"a",text:"x".repeat(100000)}],blankRoute:false,generating:false,completionMarker:true,draftText:"",attachment:false,usageLimited:false};
 const adapter=createPageActions({read:()=>raw,classify:classifyPage,effects:{}});
 const before=adapter.observe(prior);
 assert.equal(adapter.observe(prior).guardToken,before.guardToken);
 raw.turns[0].text="edited";
 assert.equal(adapter.observe(prior).guardToken,before.guardToken);
 raw.turns=raw.turns.slice(2);
 assert.equal(adapter.observe(prior).guardToken,before.guardToken);
 raw.turns[0].text="changed current prompt";
 assert.notEqual(adapter.observe(prior).guardToken,before.guardToken);
});
