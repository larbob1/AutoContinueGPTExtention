"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createRuntime}=require("../runtime.js");
const {createContentController}=require("../content-controller.js");
const rec={enabled:true,epoch:"e",revision:1,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},checkpoint:{state:{phase:"idle"}}};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
test("repair fences a late initial read and preserves the new runtime tick",async()=>{
 const old=deferred(),fresh=deferred();let reads=0,writes=0,effects=0;
 const rt=createRuntime({id:"tab",store:{read:()=>++reads===1?old.promise:fresh.promise,checkpoint:async()=>{writes++}},decide:s=>({action:"wait",state:s}),observe:()=>({guardToken:"g"}),execute:()=>{effects++;return true}});
 const first=rt.tick();
 assert.equal(rt.repair(),true);
 const second=rt.tick();
 assert.notEqual(first,second);
 old.resolve(rec);assert.equal(await first,false);
 assert.equal(rt.tick(),second);
 fresh.resolve(rec);assert.equal(await second,true);
 assert.equal(effects,0);assert.equal(writes,1);
});
test("repair refuses a pending checkpoint and never starts a competing tick",async()=>{
 const pending=deferred();let reads=0,writes=0;
 const rt=createRuntime({id:"tab",store:{read:async()=>{reads++;return rec},checkpoint:()=>{writes++;return pending.promise}},decide:s=>({action:"wait",state:{...s,phase:"idle",stableKey:"new"}}),observe:()=>({guardToken:"g"}),execute:()=>{throw Error("unexpected effect")}});
 const tick=rt.tick();await flush();assert.equal(writes,1);
 assert.equal(rt.repair(),false);assert.equal(rt.tick(),tick);
 assert.equal(reads,1);
 pending.resolve(rec);assert.equal(await tick,true);
});
test("watchdog repair uses matching epoch and a two-minute stalled read",async()=>{
 let now=1000,reads=0,adapters=0;
 const hung=deferred(),fresh=deferred();
 const c=createContentController({clock:()=>now,store:{
  read:()=>{reads++;return reads===3?hung.promise:reads===4?fresh.promise:Promise.resolve(rec)},
  checkpoint:async()=>({...rec,revision:2}),listPresets:async()=>({revision:0,items:[]})
 },makeRuntime:o=>createRuntime({...o,clock:()=>now,decide:s=>({action:"wait",state:s})}),
 makeAdapter:()=>{adapters++;return {observe:()=>({guardToken:"g",online:true,authenticated:true,supported:true,ready:true,attachment:false})}},
 publish:()=>{}});
 await c.tick();assert.equal(c.health("e").heartbeatAt,1000);
 const first=c.tick();await flush();assert.equal(reads,3);
 assert.equal(c.wake("wrong","repair-controller"),false);
 assert.equal(c.wake("e","unknown"),false);
 now=120999;assert.equal(c.wake("e","repair-controller"),false);
 now=121000;assert.equal(c.wake("e","repair-controller"),true);
 const second=c.tick();assert.notEqual(first,second);
 assert.equal(adapters,1);
 hung.resolve(rec);await first;
 assert.equal(c.tick(),second);
 assert.equal(c.health("e").heartbeatAt,1000);
 fresh.resolve(rec);await second;
 assert.equal(c.health("e").heartbeatAt,121000);
 assert.equal(adapters,1);
});
