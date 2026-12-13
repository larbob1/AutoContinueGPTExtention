"use strict";
const {decide}=require("../core.js");
const {createRuntime}=require("../runtime.js");
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(decide,createRuntime,createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000;const disk={},settings={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const sched=createActionScheduler({clock:()=>now,storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))}});
 const tabs=Array.from({length:20},(_,i)=>{
  const id="tab-"+i;let rec={enabled:true,epoch:"e-"+i,revision:0,settings,checkpoint:null},draft=false,submitted=0,completed=0,accepted=false,navigations=0,firstSend=null,insertAt=null;
  const store={read:async()=>rec,checkpoint:async(_,e,v,state)=>{if(e!==rec.epoch||v!==rec.revision)throw Error("stale");rec={...rec,revision:v+1,checkpoint:{state}};if(state.completedAssistantId)completed++;return rec},authorize:async(_,e,v)=>e===rec.epoch&&v===rec.revision,acquireAction:async()=>sched.acquire(id)};
  const observe=()=>({guardToken:"g-"+submitted+"-"+draft,pageId:id,composerKey:"c",readyKey:submitted?"a-"+submitted:"blank",online:true,supported:true,authenticated:true,ready:true,busy:false,blank:submitted===0,responseComplete:submitted>0&&!draft,draft,ownedDraft:draft,exactPrompt:draft,sendReady:draft,newTurn:false,accepted:accepted&&!draft,latestAssistantId:submitted?"a-"+submitted:null,attachment:false,manualInteraction:false,usageLimited:false});
  const run=createRuntime({id,store,decide,observe,clock:()=>now,execute:a=>{
   if(a.startsWith("insert-")){draft=true;accepted=false;insertAt=now;return true}
   if(a.startsWith("send-")){if(!draft)throw Error("missing draft");draft=false;accepted=true;submitted++;if(firstSend===null)firstSend=now;return true}
   if(a==="new-chat"){navigations++;return false}
   throw Error("unexpected action "+a)
  }});
  return {run,get submitted(){return submitted},get completed(){return completed},get navigations(){return navigations},get firstSend(){return firstSend},get insertAt(){return insertAt}};
 });
 for(let tick=0;tick<=600;tick++){now=1000+tick*1000;for(const t of tabs)await t.run.tick()}
 const counts=tabs.map(t=>({submitted:t.submitted,completed:t.completed,navigations:t.navigations,firstSend:t.firstSend}));
 check("twenty synthetic tabs each submit at least two prompts",counts.every(t=>t.submitted>=2));
 check("every tab verifies two completed responses",counts.every(t=>t.completed>=2));
 check("no premature navigation during healthy queue contention",counts.every(t=>t.navigations===0));
 check("shared window induces waits beyond prior preparation deadline",counts.some(t=>t.firstSend>=160000));
 return {checks:R,counts};
}
tests(decide,createRuntime,createActionScheduler).then(r=>console.log(`${r.checks.length} integrated scheduler checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
