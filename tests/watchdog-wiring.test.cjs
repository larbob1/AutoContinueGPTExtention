"use strict";
const {createProgressSupervisor,withDeadline}=require("../progress-supervisor.js");
const {createContentController}=require("../content-controller.js");
const {progressWatch}=require("../progress-watchdog.js");
async function tests(createProgressSupervisor,withDeadline,createContentController,progressWatch){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let timeout;
 const late=new Promise(()=>{});
 const pending=withDeadline(()=>late,5,{set:f=>{timeout=f;return 1},clear:()=>{}});
 timeout();let rejected=false;try{await pending}catch{rejected=true}check("hung request bounded",rejected);
 let rec={enabled:true,epoch:"e",revision:0,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},checkpoint:null,progress:{epoch:"e",startedAt:0,lastProgressAt:0,sequence:0}},now=1800000,logs=[],calls=[],values={};
 const api={tabs:{query:async()=>[{id:1,url:"https://chatgpt.com/"},{id:2,url:"https://chatgpt.com/"}],sendMessage:(id,m)=>{calls.push([id,m.type]);if(id===1)return late;return Promise.resolve(m.type==="health"?{epoch:"e",heartbeatAt:now,online:true,authenticated:true,supported:true,serviceReady:true}:true)}},storage:{session:{get:async k=>({[k]:values[k]}),set:async v=>Object.assign(values,v),remove:async k=>delete values[k]}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const deadline=async task=>{const v=task();return Promise.race([v,Promise.resolve().then(()=>{throw Error("deadline")})])};
 const supervisor=createProgressSupervisor({api,bridge:{handle:async()=>rec},watch:progressWatch,clock:()=>now,report:(s,id)=>logs.push([s,id]),deadline});
 await supervisor.tick();
 check("hung tab does not block healthy tab",calls.some(x=>x[0]===2&&x[1]==="wake"));
 check("missing health reported",logs.some(x=>x[0].includes("health unavailable")&&x[1]===1));
 check("both tabs retain incident accounting",logs.filter(x=>x[0].startsWith("Critical")).length===2);
 let ticks=0,stopped=false;
 const c=createContentController({store:{read:async()=>rec,listPresets:async()=>({items:[],revision:0})},clock:()=>now,publish:()=>{},makeAdapter:()=>({observe:()=>({online:true,authenticated:true,supported:true,ready:true,attachment:false,draft:false})}),makeRuntime:o=>({tick:async()=>{ticks++;await o.store.read()},stop:async()=>{stopped=true;rec={...rec,enabled:false};return true}})});
 check("uninitialized controller denies health",c.health("e")===null);
 await c.tick();check("health exposes completed tick heartbeat",c.health("e").heartbeatAt===now);
 check("wrong epoch cannot wake",!c.wake("old"));
 check("matching epoch wakes",c.wake("e"));await c.tick();check("wake coalesces with regular tick",ticks===2);
 await c.action("stop");check("stop prevents later wake and health",stopped&&!c.wake("e")&&c.health("e")===null);
 return R;
}
tests(createProgressSupervisor,withDeadline,createContentController,progressWatch).then(r=>console.log(`${r.length} watchdog wiring checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
