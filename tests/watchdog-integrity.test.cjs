"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const key="autocontinue:watch:v1:1",now=1801000;
 const progress={epoch:"e",startedAt:1000,lastProgressAt:1000,sequence:0};
 const baseline={epoch:"e",startedAt:1000,lastProgressAt:1000,lastClock:1000,lastSequence:0,lastRequestAt:null,lastRequest:null,criticalRecorded:false};
 function fixture(rec={enabled:true,epoch:"e",progress},prior=baseline){
  let saved=prior,logs=[],calls=[],writes=0,removes=0;
  const api={tabs:{query:async()=>[{id:1,url:"https://chatgpt.com/"}],sendMessage:async(id,m)=>{calls.push(m.type);return m.type==="health"?{epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}:true}},storage:{session:{get:async()=>({[key]:saved}),set:async v=>{writes++;saved=v[key]},remove:async()=>{removes++;saved=null}}},alarms:{create(){},onAlarm:{addListener(){}}}};
  const s=createProgressSupervisor({api,bridge:{handle:async()=>rec},watch:progressWatch,clock:()=>now,deadline:task=>task(),report:m=>logs.push(m)});
  return {s,logs,calls,get saved(){return saved},get writes(){return writes},get removes(){return removes}};
 }
 let f=fixture();await f.s.tick();check("valid monitor evaluates deadline",f.logs.some(x=>x.startsWith("Critical"))&&f.calls.includes("wake"));
 for(const bad of [undefined,{enabled:true},{enabled:true,epoch:"e",progress:{...progress,sequence:-1}},{enabled:true,epoch:"e",progress:{...progress,lastProgressAt:0}},{enabled:true,epoch:"e",progress:{...progress,lastProgressAt:now+1}}]){
  f=fixture(bad===undefined?null:bad);await f.s.tick();check("invalid authority is visible and does not mutate monitor "+R.length,f.logs.length>0&&f.writes===0&&f.removes===0&&f.calls.length===0);
 }
 f=fixture({enabled:false});await f.s.tick();check("confirmed disabled record removes monitor",f.removes===1);
 for(const bad of [{...baseline,lastSequence:5},{...baseline,lastProgressAt:2000},{...baseline,lastRequestAt:NaN},{...baseline,criticalRecorded:"yes"}]){
  f=fixture({enabled:true,epoch:"e",progress},bad);await f.s.tick();check("inconsistent monitor reconstructed without wake "+R.length,f.logs.some(x=>x.includes("rebuilding"))&&f.writes===1&&f.saved.lastSequence===0&&f.saved.lastProgressAt===1000&&!f.calls.includes("wake"));
 }
 f=fixture({enabled:true,epoch:"e",progress},{...baseline,lastClock:now+1});await f.s.tick();check("clock rollback preserves record and prohibits wake",f.logs.some(x=>x.includes("clock reversed"))&&f.writes===0&&f.calls.length===0);
 f=fixture({enabled:true,epoch:"e",progress},{...baseline,epoch:"other"});await f.s.tick();check("new lease starts from durable state",f.saved.epoch==="e"&&f.saved.lastProgressAt===1000);
 return R;
}
tests(createProgressSupervisor,progressWatch).then(r=>console.log(`${r.length} watchdog integrity checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
