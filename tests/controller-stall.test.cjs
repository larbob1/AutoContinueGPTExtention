"use strict";
const {createStateTransport}=require("../state-transport.js");
const {createRuntime}=require("../runtime.js");
const {createContentController}=require("../content-controller.js");
async function tests(createStateTransport,createRuntime,createContentController){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let alarms=new Map(),seq=0;
 const timers={set:f=>{alarms.set(++seq,f);return seq},clear:i=>alarms.delete(i)};
 const expire=()=>{for(const f of [...alarms.values()])f()};
 let mode="hang",lateResolve;
 const record={enabled:true,epoch:"e",revision:1,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},checkpoint:null};
 const client=createStateTransport({timers,send:()=>mode==="hang"?new Promise(r=>{lateResolve=r}):Promise.resolve({ok:true,value:record})});
 const q=client.read("id");await Promise.resolve();expire();
 let rejected=false;try{await q}catch{rejected=true}
 check("hung read times out",rejected&&alarms.size===0);
 mode="ready";check("next read recovers",(await client.read("id")).revision===1);
 lateResolve({ok:true,value:{...record,revision:0}});
 check("late response does not replace fresh read",(await client.read("id")).revision===1);
 mode="hang";const a=client.authorize("id","e",1);await Promise.resolve();expire();rejected=false;try{await a}catch{rejected=true}
 check("missing authorization never becomes success",rejected);
 lateResolve({ok:true,value:true});
 check("late authorization is ignored",alarms.size===0);
 let fail=true,effects=0,writes=0;
 const runtime=createRuntime({id:"id",store:{read:async()=>{if(fail)throw Error("transport");return record},checkpoint:async()=>{writes++;return record}},decide:s=>({action:"wait",state:s}),observe:()=>({guardToken:"g"}),execute:()=>{effects++;return true}});
 check("runtime failure returns unhealthy tick",await runtime.tick()===false);
 fail=false;check("runtime resumes after read recovery",await runtime.tick()===true&&effects===0&&writes===1);
 let now=1000,healthy=true;
 const controller=createContentController({clock:()=>now,store:{read:async()=>record,listPresets:async()=>({items:[],revision:0})},makeAdapter:()=>({observe:()=>({online:true,authenticated:true,supported:true,ready:true,attachment:false})}),publish:()=>{},makeRuntime:()=>({tick:async()=>healthy})});
 await controller.tick();check("healthy tick updates heartbeat",controller.health("e").heartbeatAt===1000);
 healthy=false;now=2000;await controller.tick();check("failed tick cannot mask stale heartbeat",controller.health("e").heartbeatAt===1000);
 healthy=true;now=3000;await controller.tick();check("successful recovery restores heartbeat",controller.health("e").heartbeatAt===3000);
 return R;
}
tests(createStateTransport,createRuntime,createContentController).then(r=>console.log(`${r.length} stall checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
