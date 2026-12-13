"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createContentController}=require("../content-controller.js");
const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
const record=(revision,enabled=false,settings=cfg)=>({revision,enabled,epoch:enabled?"lease":null,checkpoint:null,settings});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
test("panel render failure cannot prevent Stop or durable disabling",async()=>{
 let saved=record(1,true),stops=0,renders=0;
 const c=createContentController({
  store:{read:async()=>saved,listPresets:async()=>({revision:0,items:[]})},
  makeRuntime:()=>({tick:async()=>true,stop:async()=>{stops++;saved=record(2);return true}}),
  makeAdapter:()=>({}),publish:()=>{renders++;throw Error("view unavailable")}
 });
 await c.tick();
 assert.equal(c.state().enabled,true);
 const result=await c.action("stop");
 assert.equal(result.ok,true);assert.equal(stops,1);
 assert.equal(c.state().enabled,false);assert.equal(saved.enabled,false);
 assert.ok(renders>0);
});
test("late settings acknowledgement cannot replace state confirmed after Stop",async()=>{
 let saved=record(0),started=deferred(),pending=deferred();
 const c=createContentController({
  store:{read:async()=>saved,listPresets:async()=>({revision:0,items:[]}),
   saveSettings:()=>{started.resolve();return pending.promise}},
  makeRuntime:()=>({tick:async()=>true,stop:async()=>{saved=record(2,false,{...cfg,startingPrompt:"confirmed"});return true}}),
  makeAdapter:()=>({}),publish:()=>{}
 });
 await c.tick();
 const editing=c.action("save-settings",{...cfg,startingPrompt:"obsolete"});
 await started.promise;
 assert.equal((await c.action("stop")).ok,true);
 pending.resolve(record(1,false,{...cfg,startingPrompt:"obsolete"}));
 assert.equal((await editing).ok,false);
 assert.equal(c.state().settings.startingPrompt,"confirmed");
 assert.equal(c.state().status,"Off");
});
