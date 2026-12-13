"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1801000,logs=[],calls=[],data={},writes=[],removes=[],blocked=true,stopped=false,settle,removePending,settleRemove;
 const key="autocontinue:watch:v1:1";
 const pending=new Promise(resolve=>{settle=()=>resolve()});
 const removing=new Promise(resolve=>{settleRemove=()=>resolve()});
 const rec={enabled:true,epoch:"e",progress:{epoch:"e",startedAt:1000,lastProgressAt:1000,sequence:0},checkpoint:null};
 const api={tabs:{query:async()=>[{id:1,url:"https://chatgpt.com/"},{id:2,url:"https://chatgpt.com/"}],sendMessage:async(id,m)=>{calls.push([id,m.type]);return m.type==="health"?{epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}:true}},storage:{session:{get:async k=>({[k]:data[k]}),set:v=>{const k=Object.keys(v)[0];writes.push(k);if(k===key&&blocked)return pending;Object.assign(data,v);return Promise.resolve()},remove:k=>{removes.push(k);if(k===key&&removePending)return removing;delete data[k];return Promise.resolve()}}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const deadline=task=>{const promise=task();return promise===pending||promise===removing?Promise.reject(Error("timeout")):promise};
 const bridge={handle:async(m,s)=>s.tab.id===1&&stopped?{enabled:false}:rec};
 const sup=createProgressSupervisor({api,bridge,watch:progressWatch,clock:()=>now,deadline,report:(s,id)=>logs.push([s,id])});
 await sup.tick();
 check("critical emitted before failed monitor write",logs.some(x=>x[1]===1&&x[0].startsWith("Critical")));
 check("unconfirmed monitor write never authorizes wake",!calls.some(x=>x[0]===1&&x[1]==="wake"));
 check("other tab keeps monitoring",calls.some(x=>x[0]===2&&x[1]==="wake"));
 now+=60000;await sup.tick();
 check("pending write quarantined",writes.filter(k=>k===key).length===1&&logs.some(x=>x[1]===1&&x[0].includes("still pending")));
 stopped=true;await sup.tick();check("pending write prevents racing removal",!removes.includes(key));
 blocked=false;settle();await Promise.resolve();await sup.tick();check("late write settlement permits fresh removal",removes.filter(k=>k===key).length===1);
 removePending=true;await sup.tick();check("hung removal times out",removes.filter(k=>k===key).length===2);
 stopped=false;await sup.tick();check("new run cannot race pending removal",writes.filter(k=>k===key).length===1);
 removePending=false;settleRemove();await Promise.resolve();await sup.tick();check("monitor resumes after removal settles",writes.filter(k=>k===key).length===2);
 return R;
}
tests(createProgressSupervisor,progressWatch).then(r=>console.log(`${r.length} watchdog write isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
