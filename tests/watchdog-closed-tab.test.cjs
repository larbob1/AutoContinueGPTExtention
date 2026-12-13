"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const key=i=>"autocontinue:watch:v1:"+i,now=1801000,rec={enabled:true,epoch:"e",progress:{epoch:"e",startedAt:1000,lastProgressAt:1000,sequence:0}};
 let data={},tabs=[1,2],calls=[],writes=[],removes=[],logs=[],listener,holdWrite=true,holdHealth=false,failRemove=false,releaseWrite,releaseHealth,enteredHealth;
 const writeGate=new Promise(r=>releaseWrite=r),healthGate=new Promise(r=>releaseHealth=r),healthStarted=new Promise(r=>enteredHealth=r);
 const health={epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true};
 const api={tabs:{onRemoved:{addListener:f=>listener=f},query:async()=>tabs.map(id=>({id,url:"https://chatgpt.com/"})),sendMessage:(id,m)=>{calls.push([id,m.type]);if(id===3&&m.type==="health"&&holdHealth){enteredHealth();return healthGate}return Promise.resolve(m.type==="health"?health:true)}},storage:{session:{get:async k=>({[k]:data[k]}),set:v=>{const k=Object.keys(v)[0];writes.push(k);if(k===key(1)&&holdWrite)return writeGate;Object.assign(data,v);return Promise.resolve()},remove:async k=>{removes.push(k);if(k===key(4)&&failRemove)throw Error("remove failed");delete data[k]}}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const deadline=task=>{const result=task();return result===writeGate?Promise.reject(Error("timeout")):result};
 const s=createProgressSupervisor({api,bridge:{handle:async()=>rec},watch:progressWatch,clock:()=>now,deadline,report:(m,i)=>logs.push([m,i])});
 await s.tick();check("unrelated monitor continues after pending write",writes.includes(key(2))&&calls.some(([i,t])=>i===2&&t==="wake"));
 listener(1);const c=s.removed(1);check("duplicate close cleanup coalesces",c===s.removed(1));
 await Promise.resolve();check("close cannot race pending write",!removes.includes(key(1)));
 await s.tick();check("stale discovery cannot inspect or rewrite closed tab",writes.filter(k=>k===key(1)).length===1&&calls.filter(([i,t])=>i===1&&t==="health").length===1);
 holdWrite=false;data[key(1)]={late:true};releaseWrite();check("late write settles before cleanup",await c&&!Object.hasOwn(data,key(1))&&removes.filter(k=>k===key(1)).length===1);
 await s.removed(1);check("duplicate close after cleanup is harmless",removes.filter(k=>k===key(1)).length===1);
 tabs=[3,2];holdHealth=true;const scanning=s.tick();await healthStarted;
 await s.removed(3);releaseHealth(health);await scanning;
 check("closed tab during health cannot recreate monitor",!writes.includes(key(3))&&!Object.hasOwn(data,key(3)));
 check("closed tab during health receives no advisory wake",!calls.some(([i,t])=>i===3&&t==="wake"));
 data[key(4)]={old:true};failRemove=true;check("failed cleanup retained for retry",!(await s.removed(4))&&Object.hasOwn(data,key(4))&&logs.some(([m,i])=>i===4&&m.includes("cleanup failed")));
 failRemove=false;await s.tick();await s.removed(4);check("next scan retries failed cleanup",!Object.hasOwn(data,key(4))&&removes.filter(k=>k===key(4)).length===2);
 check("other tab remains monitored",Object.hasOwn(data,key(2)));
 return R;
}
tests(createProgressSupervisor,progressWatch).then(r=>console.log(`${r.length} closed-tab watchdog checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
