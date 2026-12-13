"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {progressWatch}=require("../progress-watchdog.js");
const {createContentController}=require("../content-controller.js");
async function tests(createProgressSupervisor,progressWatch,createContentController){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1801000,logs=[],calls=[],data={},hang=true,queryHang=false;
 const never=new Promise(()=>{});
 const rec={enabled:true,epoch:"e",revision:1,settings:{startingPrompt:"start",repeatingPrompt:"repeat",replaceDraft:false},checkpoint:{state:{phase:"prepare"}},progress:{epoch:"e",startedAt:1000,lastProgressAt:1000,sequence:0}};
 const api={tabs:{query:()=>queryHang?never:Promise.resolve([{id:1,url:"https://chatgpt.com/"},{id:2,url:"https://chatgpt.com/"}]),sendMessage:async(id,m)=>{calls.push([id,m.type]);return m.type==="health"?{epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}:true}},storage:{session:{get:k=>Promise.resolve({[k]:data[k]}),set:async v=>Object.assign(data,v),remove:async k=>delete data[k]}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const deadline=task=>{const result=task();return result===never?Promise.reject(Error("timeout")):result};
 const bridge={handle:(m,s)=>s.tab.id===1&&hang?never:Promise.resolve(rec)};
 const sup=createProgressSupervisor({api,bridge,watch:progressWatch,clock:()=>now,deadline,report:(s,id)=>logs.push([s,id])});
 await sup.tick();
 check("stalled state lookup reported",logs.some(x=>x[1]===1&&x[0].includes("scan failed")));
 check("healthy tab still monitored",calls.some(x=>x[0]===2&&x[1]==="health"));
 check("no blind action on missing record",!calls.some(x=>x[0]===1));
 hang=false;await sup.tick();check("previously stalled lookup can recover",calls.some(x=>x[0]===1&&x[1]==="health"));
 queryHang=true;await sup.tick();check("hung tab discovery reported",logs.some(x=>x[0]==="Watchdog scan unavailable"));
 queryHang=false;await sup.tick();check("discovery resumes after timeout",calls.filter(x=>x[1]==="health").length>=5);
 let current=rec,phase=null;
 const c=createContentController({store:{read:async()=>current,listPresets:async()=>({items:[],revision:0}),checkpoint:async(id,e,v,state)=>current={...current,revision:v+1,checkpoint:{state}}},makeRuntime:o=>({tick:async()=>{const r=await o.store.read();await o.store.checkpoint("id",r.epoch,r.revision,{phase:"response"})}}),makeAdapter:()=>({observe:s=>{phase=s.phase;return {ready:true,online:true,authenticated:true,supported:true,attachment:false}}}),publish:()=>{},clock:()=>now});
 await c.tick();c.health("e");check("health uses latest acknowledged checkpoint",phase==="response");
 return R;
}
tests(createProgressSupervisor,progressWatch,createContentController).then(r=>console.log(`${r.length} watchdog state checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
