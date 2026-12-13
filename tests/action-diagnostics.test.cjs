"use strict";
const {createRuntime}=require("../runtime.js");
async function tests(createRuntime){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 async function run({action="send-repeat",grant=true,change=null,age=0,applied=false,allow=true}={}){
  let now=1000,rec={enabled:true,epoch:"e",revision:0,checkpoint:null,settings:{startingPrompt:"PRIVATE START",repeatingPrompt:"PRIVATE REPEAT",replaceDraft:false}},obs={guardToken:"a",pageId:"private-page",ready:true,online:true},calls=0,status;
  const rt=createRuntime({id:"tab",clock:()=>now,store:{read:async()=>rec,acquireAction:async()=>grant?{issuedAt:now,expiresAt:now+5000}:null,checkpoint:async(_,e,v,state)=>rec={...rec,revision:v+1,checkpoint:{state}},authorize:async()=>{now+=age;if(change)Object.assign(obs,change);return allow}},observe:()=>({...obs}),decide:s=>({action,state:{...s,phase:"verify"}}),execute:()=>{calls++;return applied},onStatus:s=>status=s});
  await rt.tick();return {status,calls,rec};
 }
 let x=await run({grant:false});check("queue reports pending action",x.status.includes("[send-repeat]")&&x.calls===0&&x.rec.checkpoint===null);
 x=await run({action:"new-chat"});check("rejected navigation distinguished",x.status.includes("[new-chat]")&&x.calls===1&&x.rec.checkpoint.state.phase==="idle");
 x=await run({action:"insert-start"});check("rejected insertion distinguished",x.status.includes("[insert-start]"));
 x=await run({change:{usageLimited:true}});check("late usage limit distinguished without click",x.status.includes("usage limit")&&x.calls===0);
 x=await run({change:{attachment:true}});check("late attachment distinguished without click",x.status.includes("attachment")&&x.calls===0);
 x=await run({change:{guardToken:"PRIVATE REPEAT"}});check("changed evidence sanitized",x.status.includes("changed evidence")&&!x.status.includes("PRIVATE")&&x.calls===0);
 x=await run({age:5000});check("expired reservation distinguished",x.status.includes("expired action window")&&x.calls===0);
 x=await run({action:"PRIVATE START",grant:false});check("unknown action label sanitized",x.status.includes("unknown action")&&!x.status.includes("PRIVATE"));
 x=await run({allow:false});check("authorization denial distinguished",x.status.includes("Lease changed [send-repeat]")&&x.calls===0);
 return R;
}
tests(createRuntime).then(r=>console.log(`${r.length} action diagnostic checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
