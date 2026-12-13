"use strict";
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createFirefoxBridge,createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,mode=null,identityWrites=0,leaseWrites=0,arms=0,stops=0;
 const ids={},tokens={},records={};
 let release;const pending=new Promise(r=>release=r);
 const readDeadline=task=>{const v=task();return v===pending?Promise.reject(Error("read deadline")):v};
 const api={sessions:{getTabValue:id=>mode==="identity"?(mode=null,pending):Promise.resolve(ids[id]),setTabValue:async(id,k,v)=>{identityWrites++;ids[id]=v}},storage:{session:{get:k=>mode==="lease"?(mode=null,pending):Promise.resolve({[k]:tokens[k]}),set:async v=>{leaseWrites++;Object.assign(tokens,v)}}}};
 const store={read:async id=>records[id]||{enabled:false,revision:0},arm:async(id,v)=>{arms++;return records[id]={enabled:true,epoch:"e-"+(++seq),revision:v+1}},stop:async id=>{stops++;return records[id]={enabled:false,revision:(records[id]?.revision||0)+1}},authorize:async(id,e,v)=>records[id]?.enabled&&records[id]?.epoch===e&&records[id]?.revision===v};
 const b=createFirefoxBridge({api,store,makeId:()=>"id-"+(++seq),clock:()=>now,readDeadline});
 const call=(id,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 mode="identity";check("identity read timeout does not create a replacement identity",(await outcome(call(1,"read"))).code==="TAB_ID_READ"&&identityWrites===0);
 const a=await call(1,"arm",{revision:0});check("fresh identity read recovers",a.enabled&&arms===1);
 mode="lease";check("lease lookup timeout cannot authorize or revoke",(await outcome(call(1,"authorize",{epoch:a.epoch,revision:a.revision}))).code==="LIVE_LEASE_READ"&&stops===0&&leaseWrites===1);
 const other=await call(2,"arm",{revision:0});check("independent tab progresses",other.enabled&&arms===2);
 release({});await Promise.resolve();check("late lookup cannot mutate identities or leases",identityWrites===2&&leaseWrites===2&&stops===0);
 check("fresh authorization succeeds",await call(1,"authorize",{epoch:a.epoch,revision:a.revision}));
 let held=true,settle,writeCount=0,raw={};const gate=new Promise(r=>settle=r);
 const s=createActionScheduler({clock:()=>now,storage:{get:k=>held?(held=false,gate):Promise.resolve({[k]:raw[k]}),set:async v=>{writeCount++;Object.assign(raw,v)}},readDeadline:task=>{const v=task();return v===gate?Promise.reject(Error("read deadline")):v}});
 check("scheduler read timeout cannot grant or write",!(await outcome(s.acquire("a"))).ok&&writeCount===0);
 const g=await s.acquire("b");check("scheduler recovers on subsequent fresh read",g.expiresAt===6000&&writeCount===1);
 settle({});await Promise.resolve();check("late read does not overwrite active grant",writeCount===1&&await s.acquire("a")===null);
 now=6000;check("reservation still enforces spacing",!!await s.acquire("a"));
 return R;
}
tests(createFirefoxBridge,createActionScheduler).then(r=>console.log(`${r.length} browser read deadline checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
