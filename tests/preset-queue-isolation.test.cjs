"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createStore,createFirefoxBridge){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,disk={},ids={},tokens={},hold=false,release,entered,libraryWrites=0;
 const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const makeId=()=>"id-"+(++seq);
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>{if(Object.hasOwn(v,"autocontinue:v1:library")){libraryWrites++;if(hold){hold=false;entered();await gate}}Object.assign(disk,JSON.parse(JSON.stringify(v)))}},makeId,clock:()=>now});
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{ids[i]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>Object.assign(tokens,v)}}};
 const b=createFirefoxBridge({api,store,makeId,clock:()=>now});
 const call=(tab,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:tab,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 async function settled(p){let done=false,value;const tracked=p.then(v=>{done=true;value=v});for(let i=0;i<500&&!done;i++)await Promise.resolve();if(!done)throw Error("Unrelated command blocked");await tracked;return value}
 let a=await call(1,"saveSettings",{revision:0,value:cfg});a=await call(1,"arm",{revision:a.revision});
 let c=await call(2,"saveSettings",{revision:0,value:cfg});c=await call(2,"arm",{revision:c.revision});
 hold=true;const first=outcome(call(3,"savePreset",{revision:0,value:{name:"Project",prompt:"one"}}));await started;
 check("unrelated active read survives pending preset write",(await settled(call(1,"read"))).enabled);
 check("authorization survives pending preset write",await settled(call(1,"authorize",{epoch:a.epoch,revision:a.revision})));
 const cp=await settled(call(1,"checkpoint",{epoch:a.epoch,revision:a.revision,value:{phase:"idle"}}));check("checkpoint survives stalled library",cp.revision===a.revision+1);
 const stop=await settled(call(2,"stop"));check("durable Stop survives stalled library",!stop.enabled&&tokens["autocontinue-live-lease-v1:"+ids[2]]===null);
 check("stopped lease remains unauthorized",!(await settled(call(2,"authorize",{epoch:c.epoch,revision:c.revision}))));
 check("duplicate pending preset rejected",(await outcome(call(3,"savePreset",{revision:0,value:{name:"Duplicate",prompt:"two"}}))).code==="COMMAND_PENDING");
 const expired=outcome(call(4,"savePreset",{revision:0,value:{name:"Expired",prompt:"two"}}));
 const closed=outcome(call(5,"listPresets"));await settled(call(6,"read"));await settled(b.removed(5));now+=6000;
 check("no competing library mutation while pending",libraryWrites===1);
 release();const saved=await first;check("original library write confirmed after settlement",saved.ok&&saved.v.revision===1);
 check("expired queued mutation never executes",(await expired).code==="COMMAND_EXPIRED"&&libraryWrites===1);
 check("closed queued library command rejected",!(await closed).ok);
 const lib=await call(4,"listPresets");check("library recovers with correct revision",lib.revision===1&&lib.items.length===1&&lib.items[0].name==="Project");
 const stale=await outcome(call(4,"savePreset",{revision:0,value:{name:"Stale",prompt:"two"}}));check("stale revision still rejected",!stale.ok&&libraryWrites===1);
 return R;
}
tests(createStore,createFirefoxBridge).then(r=>console.log(`${r.length} preset queue isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
