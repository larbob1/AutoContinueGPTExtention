"use strict";
const {decide}=require("../core.js");
const {createRuntime}=require("../runtime.js");
const {createActionScheduler}=require("../action-scheduler.js");
const {createStore}=require("../store.js");
async function tests(decide,createRuntime,createActionScheduler,createStore){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000;const disk={},settings={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const sched=createActionScheduler({clock:()=>now,storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))}});
 const backing={},realStore=createStore({storage:{get:async k=>({[k]:backing[k]}),set:async v=>Object.assign(backing,JSON.parse(JSON.stringify(v)))},makeId:(()=>{let n=0;return ()=>"lease-"+(++n)})(),clock:()=>now});
 const tabs=await Promise.all(Array.from({length:20},async(_,i)=>{
  const id="tab-"+i;let rec=await realStore.saveSettings(id,0,settings);rec=await realStore.arm(id,rec.revision);let draft=false,submitted=0,accepted=false,navigations=0,firstSend=null;
  const store={...realStore,checkpoint:async(...args)=>{rec=await realStore.checkpoint(...args);return rec},acquireAction:async()=>sched.acquire(id)};
  const observe=()=>({guardToken:"g-"+submitted+"-"+draft,pageId:id,composerKey:"c",readyKey:submitted?"a-"+submitted:"blank",online:true,supported:true,authenticated:true,ready:true,busy:false,blank:submitted===0,responseComplete:submitted>0&&!draft,draft,ownedDraft:draft,exactPrompt:draft,sendReady:draft,newTurn:false,accepted:accepted&&!draft,latestAssistantId:submitted?"a-"+submitted:null,attachment:false,manualInteraction:false,usageLimited:false});
  const run=createRuntime({id,store,decide,observe,clock:()=>now,execute:a=>{
   if(a.startsWith("insert-")){draft=true;accepted=false;return true}
   if(a.startsWith("send-")){if(!draft)throw Error("missing draft");draft=false;accepted=true;submitted++;if(firstSend===null)firstSend=now;return true}
   if(a==="new-chat"){navigations++;return false}
   throw Error("unexpected action "+a)
  }});
  return {run,get submitted(){return submitted},get completed(){return rec.progress.sequence},get navigations(){return navigations},get firstSend(){return firstSend}};
 }));
 for(let tick=0;tick<=600;tick++){now=1000+tick*1000;for(const t of tabs)await t.run.tick()}
 const counts=tabs.map(t=>({submitted:t.submitted,completed:t.completed,navigations:t.navigations,firstSend:t.firstSend}));
 check("twenty synthetic tabs each submit at least two prompts",counts.every(t=>t.submitted>=2));
 check("every tab verifies two completed responses",counts.every(t=>t.completed>=2));
 check("verified responses never exceed actual submissions",counts.every(t=>t.completed<=t.submitted));
 check("no premature navigation during healthy queue contention",counts.every(t=>t.navigations===0));
 check("shared window induces waits beyond prior preparation deadline",counts.some(t=>t.firstSend>=160000));
 return {checks:R,counts};
}
tests(decide,createRuntime,createActionScheduler,createStore).then(r=>console.log(`${r.checks.length} integrated scheduler checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
