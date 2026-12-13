"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync(require("node:path").join(__dirname,"../content.js"),"utf8");
test("bootstrap retries failed panel construction; one timer survives a pending tick",()=>{
 let attempts=0,controllers=0,ticks=0,seq=0,wakes=[],listener;
 const jobs=new Map(),events={},warnings=[];
 const pending=new Promise(()=>{});
 const host={isConnected:false};
 const body={append(node){node.isConnected=true}};
 const ctx=vm.createContext({
  crypto:{randomUUID:()=>"doc"},
  document:{body,addEventListener(){}},
  window:{addEventListener:(n,f)=>events[n]=f},
  location:{pathname:"/",search:""},navigator:{onLine:true},
  browser:{runtime:{sendMessage:()=>{},onMessage:{addListener:f=>listener=f}}},
  console:{warn:s=>warnings.push(s)},
  setTimeout:f=>{jobs.set(++seq,f);return seq},
  clearTimeout:i=>jobs.delete(i),
  createCompletionTracker:()=>()=>false,createInputScope:()=>({owns:()=>false}),createStateTransport:()=>({}),
  AutoContinuePanel:{mountPanel(){attempts++;if(attempts===1)throw Error("synthetic startup failure");return {host,setState(){},destroy(){host.isConnected=false}}}},
  createContentController:()=>{controllers++;return {tick:()=>{ticks++;return pending},invalidate(){},health:()=>null,wake:(epoch,request)=>{wakes.push([epoch,request]);return true}}}
 });
 function timer(){assert.equal(jobs.size,1);const [id,fn]=jobs.entries().next().value;jobs.delete(id);fn()}
 vm.runInContext(source,ctx);
 assert.equal(attempts,1);assert.equal(controllers,0);assert.equal(jobs.size,1);
 vm.runInContext(source,ctx);assert.equal(jobs.size,1);
 timer();assert.equal(attempts,2);assert.equal(controllers,1);assert.equal(ticks,1);assert.equal(host.isConnected,true);
 host.isConnected=false;timer();assert.equal(host.isConnected,true);assert.equal(ticks,2);assert.equal(jobs.size,1);
 listener({channel:"autocontinue:watch:v1",type:"wake",epoch:"e",request:"repair-controller"});
 assert.deepEqual(wakes,[["e","repair-controller"]]);assert.equal(jobs.size,1);
 events.pagehide();assert.equal(jobs.size,0);
 events.pageshow({persisted:true});assert.equal(jobs.size,1);assert.equal(controllers,1);
 events.pageshow({persisted:true});assert.equal(jobs.size,1);
 assert.equal(warnings.length,1);
});
