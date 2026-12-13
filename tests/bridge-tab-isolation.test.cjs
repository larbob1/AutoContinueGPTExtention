"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createStore,createFirefoxBridge,createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,disk={},ids={},tokens={},holdKey=null,release,entered;
 const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r),makeId=()=>"id-"+(++seq);
 const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>{if(Object.hasOwn(v,holdKey)){holdKey=null;entered();await gate}Object.assign(disk,JSON.parse(JSON.stringify(v)))}},makeId,clock:()=>now});
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{ids[i]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>Object.assign(tokens,JSON.parse(JSON.stringify(v)))}}};
 const scheduler=createActionScheduler({storage:api.storage.session,clock:()=>now});
 const b=createFirefoxBridge({api,store,makeId,scheduler,clock:()=>now});
 const call=(tab,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:tab,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 async function settled(p){let done=false,v;const t=p.then(x=>{v=x;done=true});for(let i=0;i<1000&&!done;i++)await Promise.resolve();if(!done)throw Error("Unrelated command blocked");await t;return v}
 const arm=async tab=>{const a=await call(tab,"saveSettings",{revision:0,value:cfg});return call(tab,"arm",{revision:a.revision})};
 const [a,c]=await Promise.all([arm(1),arm(2)]);
 holdKey="autocontinue:v1:tab:"+ids[1];const pending=outcome(call(1,"checkpoint",{epoch:a.epoch,revision:a.revision,value:{phase:"idle"}}));await started;
 check("unrelated read succeeds despite pending authoritative write",(await settled(call(2,"read"))).enabled);
 const cp=await settled(call(2,"checkpoint",{epoch:c.epoch,revision:c.revision,value:{phase:"idle"}}));check("unrelated checkpoint succeeds",cp.revision===c.revision+1);
 const grant=await settled(call(2,"acquireAction",{epoch:c.epoch,revision:cp.revision}));check("unrelated grant preserves shared action scheduler",grant.expiresAt===6000);
 check("unrelated authorization succeeds",await settled(call(2,"authorize",{epoch:c.epoch,revision:cp.revision})));
 ids[3]=ids[1];const duplicate=await settled(call(3,"read"));check("duplicated tab receives independent identity despite stalled owner",!duplicate.enabled&&ids[3]!==ids[1]);
 const s1=call(1,"stop"),s2=call(1,"stop");check("same-tab Stop coalesces",s1===s2);
 check("pending Stop denies fresh same-tab authorization",!(await outcome(call(1,"authorize",{epoch:a.epoch,revision:a.revision}))).ok);
 const otherStop=await settled(call(2,"stop"));check("unrelated durable Stop succeeds",!otherStop.enabled&&tokens["autocontinue-live-lease-v1:"+ids[2]]===null);
 let stopped=false;s1.then(()=>stopped=true);await Promise.resolve();check("same-tab Stop waits for actual write settlement",!stopped);
 release();check("in-flight checkpoint cannot acknowledge superseded run",!(await pending).ok);
 const off=await s1;check("original Stop revokes lease after settlement",!off.enabled&&tokens["autocontinue-live-lease-v1:"+ids[1]]===null);
 const fresh=await call(1,"arm",{revision:off.revision});check("explicit new lease succeeds",fresh.enabled&&fresh.epoch!==a.epoch);
 check("old lease denied",!(await call(1,"authorize",{epoch:a.epoch,revision:fresh.revision})));
 await b.removed(1);check("removed tab cannot submit new commands",(await outcome(call(1,"read"))).code==="TAB_CLOSED");
 return R;
}
tests(createStore,createFirefoxBridge,createActionScheduler).then(r=>console.log(`${r.length} bridge tab isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
