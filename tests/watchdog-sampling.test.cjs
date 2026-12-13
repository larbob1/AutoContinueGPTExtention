"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const key="autocontinue:watch:v1:1";
 let now=2000,shift=20,sequence=0,logs=[],calls=[],saved={epoch:"e",startedAt:1000,lastProgressAt:1000,lastClock:1000,lastSequence:0,lastRequestAt:null,lastRequest:null,criticalRecorded:false};
 const api={tabs:{query:async()=>[{id:1,url:"https://chatgpt.com/"}],sendMessage:async(id,m)=>{calls.push(m.type);if(m.type==="health"){now+=shift;return {epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}}return true}},storage:{session:{get:async()=>({[key]:saved}),set:async v=>{saved=v[key]},remove:async()=>{saved=null}}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const bridge={handle:async()=>({enabled:true,epoch:"e",progress:{epoch:"e",startedAt:1000,lastProgressAt:1000,sequence}})};
 const sup=createProgressSupervisor({api,bridge,watch:progressWatch,clock:()=>now,deadline:task=>task(),report:m=>logs.push(m)});
 await sup.tick();check("heartbeat sampled during health request is current",saved.lastClock===2020&&!calls.includes("wake"));
 sequence=1;now=3000;await sup.tick();check("new durable sequence at same millisecond accepted",saved.lastSequence===1&&saved.lastProgressAt===1000&&!logs.some(x=>x.includes("rebuilding")));
 const before=saved;shift=-1;now=4000;await sup.tick();check("clock reversal during health preserves monitor",saved===before&&logs.some(x=>x.includes("clock reversed during health"))&&!calls.includes("wake"));
 const obs={enabled:true,epoch:"e",heartbeatAt:5000,online:true,authenticated:true,supported:true,serviceReady:true};
 const result=progressWatch(before,{...obs,completion:{verified:true,epoch:"e",sequence:2,completedAt:1000}},5000);
 check("equal timestamp with higher sequence recognized",result.accepted&&result.state.lastSequence===2);
 check("duplicate sequence still rejected",!progressWatch(result.state,{...obs,completion:{verified:true,epoch:"e",sequence:2,completedAt:5000}},5000).accepted);
 check("older timestamp with higher sequence rejected",!progressWatch(result.state,{...obs,completion:{verified:true,epoch:"e",sequence:3,completedAt:999}},5000).accepted);
 return R;
}
tests(createProgressSupervisor,progressWatch).then(r=>console.log(`${r.length} watchdog sampling checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
