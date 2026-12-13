"use strict";
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createFirefoxBridge){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const identity={},live={},records={};let seq=0,release,entered,holdRead=false;
 let gate,started;
 const pause=()=>{gate=new Promise(r=>release=r);started=new Promise(r=>entered=r);holdRead=true};
 const sender=id=>({frameId:0,url:"https://chatgpt.com/",tab:{id,url:"https://chatgpt.com/"}});
 const api={sessions:{getTabValue:async id=>identity[id],setTabValue:async(id,k,v)=>{identity[id]=v}},storage:{session:{get:async k=>({[k]:live[k]}),set:async v=>Object.assign(live,v)}}};
 const store={read:async id=>{if(holdRead){holdRead=false;entered();await gate}return records[id]||{enabled:false,revision:0}},arm:async(id,v)=>records[id]={enabled:true,epoch:"epoch-"+(++seq),revision:v+1},stop:async id=>records[id]={enabled:false,revision:(records[id]?.revision||0)+1},authorize:async()=>true};
 const b=createFirefoxBridge({api,store,makeId:()=>"id-"+(++seq)});
 const call=(type,extra={},id=1)=>b.handle({type,...extra},sender(id));
 const outcome=promise=>promise.then(v=>({ok:true,v}),()=>({ok:false}));
 await call("read");const armed=await call("arm",{revision:0});
 pause();const first=outcome(call("authorize",{epoch:armed.epoch,revision:armed.revision}));await started;
 const queued=outcome(call("authorize",{epoch:armed.epoch,revision:armed.revision}));
 const stopping=call("stop");
 check("new authorization rejected while durable queue blocked",!(await outcome(call("authorize",{epoch:armed.epoch,revision:armed.revision}))).ok);
 check("new arm rejected while stop pending",!(await outcome(call("arm",{revision:armed.revision}))).ok);
 check("new checkpoint rejected while stop pending",!(await outcome(call("checkpoint",{epoch:armed.epoch,revision:armed.revision}))).ok);
 release();check("in-flight authorization invalidated",!(await first).ok);
 check("queued authorization invalidated",!(await queued).ok);
 const stopped=await stopping;check("durable stop confirmed after original operation settles",!stopped.enabled);
 const next=await call("arm",{revision:stopped.revision});check("deliberate new arm succeeds after confirmed stop",next.enabled);
 check("new lease authorizes",await call("authorize",{epoch:next.epoch,revision:next.revision}));
 return R;
}
tests(createFirefoxBridge).then(r=>console.log(`${r.length} stop admission checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
