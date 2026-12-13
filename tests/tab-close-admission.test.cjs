"use strict";
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {installBackgroundTransport}=require("../state-transport.js");
async function tests(createFirefoxBridge,installBackgroundTransport){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let seq=0,hold=false,enter,release,started,gate,removedListener,fail=false;
 const ids={},tokens={},records={};
 const sender=id=>({frameId:0,url:"https://chatgpt.com/",tab:{id,url:"https://chatgpt.com/"}});
 const api={sessions:{getTabValue:async id=>ids[id],setTabValue:async(id,k,v)=>{ids[id]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>{if(fail){fail=false;throw Error("disk")}Object.assign(tokens,v)}}},runtime:{onMessage:{addListener(){},removeListener(){}}},tabs:{onRemoved:{addListener(f){removedListener=f},removeListener(){}}}};
 const store={read:async id=>records[id]||{enabled:false,revision:0},arm:async(id,v)=>records[id]={enabled:true,epoch:"e-"+(++seq),revision:v+1},stop:async id=>records[id]={enabled:false,revision:(records[id]?.revision||0)+1},authorize:async()=>{if(hold){hold=false;enter();await gate}return true}};
 const b=createFirefoxBridge({api,store,makeId:()=>"id-"+(++seq)});
 installBackgroundTransport({api,bridge:b});
 const call=(id,type,extra={})=>b.handle({type,...extra},sender(id)),outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 const a=await call(1,"arm",{revision:0}),other=await call(2,"arm",{revision:0});
 hold=true;gate=new Promise(r=>release=r);started=new Promise(r=>enter=r);
 const pending=outcome(call(1,"authorize",{epoch:a.epoch,revision:a.revision}));await started;
 removedListener(1);
 check("close event immediately rejects new commands",(await outcome(call(1,"read"))).code==="TAB_CLOSED");
 const cleanup=b.removed(1);check("duplicate removal shares cleanup",cleanup===b.removed(1));
 check("close latch rejects stale arm",(await outcome(call(1,"arm",{revision:a.revision}))).code==="TAB_CLOSED");
 release();const auth=await pending;check("in-flight authorization denied",!auth.ok||auth.v===false);
 await cleanup;check("closed tab lease revoked",!records[ids[1]].enabled&&tokens["autocontinue-live-lease-v1:"+ids[1]]===null);
 check("other tab remains authorized",await call(2,"authorize",{epoch:other.epoch,revision:other.revision}));
 const third=await call(3,"arm",{revision:0});fail=true;const bad=await outcome(b.removed(3));check("uncertain cleanup reported and closed gate retained",!bad.ok&&(await outcome(call(3,"read"))).code==="TAB_CLOSED");
 await b.removed(3);check("cleanup can retry retained claim",tokens["autocontinue-live-lease-v1:"+ids[3]]===null&&!records[ids[3]].enabled);
 return R;
}
tests(createFirefoxBridge,installBackgroundTransport).then(r=>console.log(`${r.length} tab close admission checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
