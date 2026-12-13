"use strict";
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createFirefoxBridge){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,gate,release,entered,started,block=false,reads=0,arms=0,stops=0;const ids={},tokens={},records={};
 function pause(){gate=new Promise(r=>release=r);started=new Promise(r=>entered=r);block=true}
 const api={sessions:{getTabValue:async id=>ids[id],setTabValue:async(id,k,v)=>{ids[id]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>Object.assign(tokens,v)}}};
 const store={read:async id=>{reads++;if(block){block=false;entered();await gate}return records[id]||{enabled:false,revision:0}},arm:async(id,v)=>{arms++;return records[id]={enabled:true,epoch:"e"+(++seq),revision:v+1}},stop:async id=>{stops++;return records[id]={enabled:false,revision:(records[id]?.revision||0)+1}}};
 const b=createFirefoxBridge({api,store,makeId:()=>"id-"+(++seq),clock:()=>now});
 const call=(type,extra={},id=1)=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 pause();const first=outcome(call("read"));await started;
 const many=await Promise.all(Array.from({length:100},()=>outcome(call("read"))));
 check("100 retries rejected without queue accumulation",many.every(x=>x.code==="COMMAND_PENDING")&&reads===1);
 const arm=outcome(call("arm",{revision:0},1));now+=6000;release();
 check("expired in-flight read is not reported as fresh",(await first).code==="COMMAND_EXPIRED");
 check("expired queued arm never mutates",(await arm).code==="COMMAND_EXPIRED"&&arms===0);
 check("fresh read admitted after settlement",(await call("read")).enabled===false);
 await call("arm",{revision:0});pause();const rd=outcome(call("read"));await started;
 const s1=call("stop"),s2=call("stop");check("duplicate stops share pending operation",s1===s2);
 now+=12000;release();await rd;
 check("Stop never expires and executes once",!(await s1).enabled&&stops===1);
 const s3=await call("stop");check("later explicit stop is accepted after settlement",!s3.enabled&&stops===2);
 return R;
}
tests(createFirefoxBridge).then(r=>console.log(`${r.length} queue admission checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
