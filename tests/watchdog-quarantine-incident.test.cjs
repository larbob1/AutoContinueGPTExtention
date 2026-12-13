"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,sequence=0,lastProgressAt=1000,enabled=true,blocked=true,settle,logs=[],calls=[],reads=[],writes=[],removes=[],data={};
 const key="autocontinue:watch:v1:1",pending=new Promise(r=>settle=r);
 const api={tabs:{query:async()=>[1,2].map(id=>({id,url:"https://chatgpt.com/"})),sendMessage:async(id,m)=>{calls.push([id,m.type]);return m.type==="health"?{epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}:true}},storage:{session:{get:async k=>{reads.push(k);return {[k]:data[k]}},set:v=>{const k=Object.keys(v)[0];writes.push(k);if(k===key&&blocked)return pending;Object.assign(data,v);return Promise.resolve()},remove:async k=>{removes.push(k);delete data[k]}}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const bridge={handle:async(m,s)=>({enabled:s.tab.id===1?enabled:true,epoch:"e",progress:{epoch:"e",startedAt:1000,lastProgressAt:s.tab.id===1?lastProgressAt:now,sequence:s.tab.id===1?sequence:0}})};
 const deadline=task=>{const v=task();return v===pending?Promise.reject(Error("timeout")):v};
 const s=createProgressSupervisor({api,bridge,watch:progressWatch,clock:()=>now,deadline,report:(m,i)=>logs.push([m,i])});
 const critical=()=>logs.filter(([m,i])=>i===1&&m.startsWith("Critical")).length;
 await s.tick();check("initial stalled write occurs before deadline",writes.filter(k=>k===key).length===1&&critical()===0);
 now=1800999;await s.tick();check("no premature critical warning",critical()===0);
 now=1801000;await s.tick();check("quarantined monitor still detects 30-minute failure",critical()===1);
 check("no competing read or write to quarantined monitor",writes.filter(k=>k===key).length===1&&reads.filter(k=>k===key).length===1);
 check("quarantined monitor requests no additional health or wake",calls.filter(([i])=>i===1).length===1);
 check("other tab continues monitoring",writes.filter(k=>k!==key).length===3);
 sequence++;lastProgressAt=now;now+=60000;await s.tick();check("fresh authoritative response clears overdue condition",critical()===1);
 enabled=false;now+=1800000;await s.tick();check("stopped run has no overdue incident or competing removal",critical()===1&&!removes.includes(key));
 enabled=true;await s.tick();check("new overdue interval reported despite pending monitor write",critical()===2);
 blocked=false;settle();await Promise.resolve();await s.tick();check("monitor resumes normally on settlement",writes.filter(k=>k===key).length===2&&data[key].lastSequence===sequence&&data[key].criticalRecorded===true);
 return R;
}
tests(createProgressSupervisor,progressWatch).then(r=>console.log(`${r.length} quarantined monitor incident checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
