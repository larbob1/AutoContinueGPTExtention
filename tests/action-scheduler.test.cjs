"use strict";
const {createActionScheduler}=require("../action-scheduler.js");
const {createRuntime}=require("../runtime.js");
async function tests(createActionScheduler,createRuntime){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,fail=false;const data={};
 const storage={async get(k){return {[k]:data[k]}},async set(v){if(fail){fail=false;throw Error("disk")};Object.assign(data,JSON.parse(JSON.stringify(v)))}};
 const make=()=>createActionScheduler({storage,clock:()=>now});
 let s=make();
 const grants=await Promise.all(Array.from({length:20},(_,i)=>s.acquire("tab-"+i)));
 check("20 simultaneous requests receive only one window",grants.filter(Boolean).length===1);
 s=make();check("background restart preserves reservation",await s.acquire("other")===null);
 now=5999;check("no early grant",await s.acquire("other")===null);
 now=6000;for(let i=1;i<20;i++)await s.cancel("tab-"+i);check("next window available at expiry",(await s.acquire("other")).expiresAt===11000);
 now=5000;check("clock reversal refuses new grant",await s.acquire("other")===null);
 now=11000;fail=true;let error=false;try{await s.acquire("a")}catch{error=true}check("storage failure rejects grant",error);
 check("scheduler recovers after failed write",!!await s.acquire("a"));
 let effects=0,writes=0,mode="deny";
 const record={enabled:true,epoch:"e",revision:0,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},checkpoint:null};
 const mk=()=>createRuntime({id:"tab",clock:()=>now,store:{read:async()=>record,acquireAction:async()=>mode==="deny"?null:{issuedAt:now,expiresAt:now+5000},checkpoint:async(id,e,v,state)=>{writes++;if(mode==="expire")now+=5000;return {...record,revision:v+1,checkpoint:{state}}},authorize:async()=>true},observe:()=>({guardToken:"g",attachment:false}),decide:s=>({action:"send-repeat",state:{...s,phase:"verify"}}),execute:()=>{effects++;return true}});
 await mk().tick();check("denied grant does not checkpoint or send",writes===0&&effects===0);
 mode="expire";await mk().tick();check("expired grant blocks send and rolls back",effects===0&&writes===2);
 mode="allow";await mk().tick();check("current grant permits action",effects===1);
 return R;
}
tests(createActionScheduler,createRuntime).then(r=>console.log(`${r.length} scheduling checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
