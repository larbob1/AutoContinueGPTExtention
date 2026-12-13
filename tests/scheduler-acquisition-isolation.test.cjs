"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createStore,createFirefoxBridge,createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,disk={},ids={},tokens={},gate,release,entered,started,hold=false;
 const key="autocontinue:action-window:v1",makeId=()=>"id-"+(++seq),cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const pause=()=>{gate=new Promise(r=>release=r);started=new Promise(r=>entered=r);hold=true};
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))},makeId,clock:()=>now});
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{ids[i]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>{if(hold&&Object.hasOwn(v,key)){hold=false;entered();await gate}Object.assign(tokens,JSON.parse(JSON.stringify(v)))}}}};
 const scheduler=createActionScheduler({storage:api.storage.session,clock:()=>now});
 const b=createFirefoxBridge({api,store,makeId,scheduler,clock:()=>now});
 const call=(tab,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:tab,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 async function settled(p){let done=false,v;const t=p.then(x=>{v=x;done=true});for(let i=0;i<1000&&!done;i++)await Promise.resolve();if(!done)throw Error("Tab lane remained blocked");await t;return v}
 const arm=async tab=>{const a=await call(tab,"saveSettings",{revision:0,value:cfg});return call(tab,"arm",{revision:a.revision})};
 const req=(tab,r)=>call(tab,"acquireAction",{epoch:r.epoch,revision:r.revision});
 const a=await arm(1);
 pause();const pending=req(1,a);await started;
 check("duplicate acquisition stays bounded",(await outcome(req(1,a))).code==="COMMAND_PENDING");
 check("same-tab read independent of scheduler write",(await settled(call(1,"read"))).enabled);
 const off=await settled(call(1,"stop"));check("same-tab Stop confirmed while acquisition pending",!off.enabled&&tokens["autocontinue-live-lease-v1:"+ids[1]]===null);
 const fresh=await settled(call(1,"arm",{revision:off.revision}));check("explicit fresh lease does not wait for old scheduler",fresh.enabled&&fresh.epoch!==a.epoch);
 release();check("late grant denied to superseded session",await pending===null);
 check("late reservation not released early",tokens[key].grant.expiresAt===6000);
 check("fresh lease respects existing reservation",await req(1,fresh)===null);
 now=6000;pause();const second=req(1,fresh);await started;
 const changed=await settled(call(1,"checkpoint",{epoch:fresh.epoch,revision:fresh.revision,value:{phase:"idle"}}));check("checkpoint can proceed during scheduler wait",changed.revision===fresh.revision+1);
 release();check("late grant denied after revision changes",await second===null);
 now=11000;pause();const third=req(1,changed);await started;
 await settled(b.removed(1));check("closed tab durably revoked despite pending acquisition",!(await store.read(ids[1])).enabled);
 release();check("late grant denied to closed tab",await third===null);
 now=16000;const other=await arm(2);check("other tab can get a fresh reservation after expiry",!!await req(2,other));
 return R;
}
tests(createStore,createFirefoxBridge,createActionScheduler).then(r=>console.log(`${r.length} scheduler acquisition isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
