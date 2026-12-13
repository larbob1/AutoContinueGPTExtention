"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createStore,createFirefoxBridge,createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,disk={},ids={},tokens={},hold=false,release,entered,cancels=0;
 const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r),makeId=()=>"id-"+(++seq),key="autocontinue:action-window:v1";
 const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))},makeId,clock:()=>now});
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{ids[i]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>{if(hold&&Object.hasOwn(v,key)){hold=false;entered();await gate}Object.assign(tokens,JSON.parse(JSON.stringify(v)))}}}};
 const real=createActionScheduler({storage:api.storage.session,clock:()=>now});
 const scheduler={acquire:real.acquire,cancel:id=>{cancels++;return real.cancel(id)}};
 const b=createFirefoxBridge({api,store,makeId,scheduler,clock:()=>now});
 const call=(tab,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:tab,url:"https://chatgpt.com/"}});
 async function settled(p){let done=false,v;const t=p.then(x=>{v=x;done=true});for(let i=0;i<1000&&!done;i++)await Promise.resolve();if(!done)throw Error("Stop blocked by optional scheduler cleanup");await t;return v}
 const arm=async tab=>{const a=await call(tab,"saveSettings",{revision:0,value:cfg});return call(tab,"arm",{revision:a.revision})};
 const [a,c]=await Promise.all([arm(1),arm(2)]);
 const g=await call(1,"acquireAction",{epoch:a.epoch,revision:a.revision});check("initial reservation confirmed",g.expiresAt===6000);
 check("second tab queued without early grant",await call(2,"acquireAction",{epoch:c.epoch,revision:c.revision})===null);
 // A real queued waiter is necessary to exercise a cancellation write.
 if(await call(1,"acquireAction",{epoch:a.epoch,revision:a.revision})!==null)throw Error("Unexpected early grant");
 hold=true;const s=call(1,"stop");await started;
 const off=await settled(s);check("Stop acknowledged despite stalled cancellation",!off.enabled&&tokens["autocontinue-live-lease-v1:"+ids[1]]===null);
 check("revoked lease denied during stalled scheduler",!(await settled(call(1,"authorize",{epoch:a.epoch,revision:off.revision}))));
 const off2=await settled(call(1,"stop"));check("repeated Stop does not accumulate pending cancellation",!off2.enabled&&cancels===1);
 await settled(b.removed(2));check("other tab closes despite stalled scheduler",!(await store.read(ids[2])).enabled&&cancels===2);
 const fresh=await settled(call(1,"arm",{revision:off2.revision}));check("explicit fresh lease independent of cleanup",fresh.enabled&&fresh.epoch!==a.epoch);
 let granted=false;const pending=call(1,"acquireAction",{epoch:fresh.epoch,revision:fresh.revision}).then(v=>{granted=true;return v});
 await Promise.resolve();await Promise.resolve();check("fresh acquisition cannot jump pending scheduler mutation",!granted);
 release();check("original active reservation not released early",await pending===null&&tokens[key].grant.expiresAt===6000);
 now=6000;check("fresh reservation available after normal expiry",!!await call(1,"acquireAction",{epoch:fresh.epoch,revision:fresh.revision}));
 return R;
}
tests(createStore,createFirefoxBridge,createActionScheduler).then(r=>console.log(`${r.length} scheduler cleanup isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
