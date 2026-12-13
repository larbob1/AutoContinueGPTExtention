"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createStore,createFirefoxBridge){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,mode="reject",ids={},tokens={},disk={},attempts=[];
 const makeId=()=>"id-"+(++seq),cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{attempts.push([i,v]);if(i===1&&mode==="reject")throw Error("write failed");ids[i]=v;if(i===4&&mode==="ambiguous")throw Error("ack failed")}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>Object.assign(tokens,JSON.parse(JSON.stringify(v)))}}};
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))},makeId,clock:()=>now});
 const b=createFirefoxBridge({api,store,makeId,clock:()=>now});
 const call=(i,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:i,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 check("failed identity write reports stage",(await outcome(call(1,"read"))).code==="TAB_ID_WRITE");
 const reserved=attempts[0][1];
 for(let i=0;i<10;i++)check("retries retain same exclusive reservation "+i,(await outcome(call(1,"read"))).code==="TAB_ID_WRITE"&&attempts.at(-1)[1]===reserved&&seq===1);
 ids[2]=reserved;check("duplicate cannot claim uncertain identity",!(await call(2,"read")).enabled&&ids[2]!==reserved);
 mode="ok";check("original tab recovers using reserved identity",!(await call(1,"read")).enabled&&ids[1]===reserved);
 const saved=await call(1,"saveSettings",{revision:0,value:cfg});const a=await call(1,"arm",{revision:saved.revision});
 check("recovered identity authorizes its own lease",await call(1,"authorize",{epoch:a.epoch,revision:a.revision}));
 mode="ambiguous";check("write applied but acknowledgement lost is reported",(await outcome(call(4,"read"))).code==="TAB_ID_WRITE"&&!!ids[4]);
 const count=attempts.length;mode="ok";check("persisted reservation reused after uncertain acknowledgement",!(await call(4,"read")).enabled&&attempts.length===count);
 await b.removed(1);check("closed tab rejects future commands",(await outcome(call(1,"read"))).code==="TAB_CLOSED");
 check("duplicate record unaffected by cleanup",!(await call(2,"read")).enabled&&ids[2]!==reserved);
 return R;
}
tests(createStore,createFirefoxBridge).then(r=>console.log(`${r.length} identity retry checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
