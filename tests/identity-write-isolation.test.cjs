"use strict";
const {createStore}=require("../store.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createStore,createFirefoxBridge){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,seq=0,disk={},ids={},tokens={},heldTab=null,release,entered,started,gate,reserved,writes=0,forcedId=null;
 const makeId=()=>forcedId===null?"id-"+(++seq):forcedId,cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const store=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>Object.assign(disk,JSON.parse(JSON.stringify(v)))},makeId,clock:()=>now});
 const pause=tab=>{heldTab=tab;started=new Promise(r=>entered=r);gate=new Promise(r=>release=r)};
 const api={sessions:{getTabValue:async i=>ids[i],setTabValue:async(i,k,v)=>{writes++;if(i===heldTab){heldTab=null;reserved=v;entered();await gate}ids[i]=v}},storage:{session:{get:async k=>({[k]:tokens[k]}),set:async v=>Object.assign(tokens,JSON.parse(JSON.stringify(v)))}}};
 const b=createFirefoxBridge({api,store,makeId,clock:()=>now});
 const call=(tab,type,extra={})=>b.handle({type,...extra},{frameId:0,url:"https://chatgpt.com/",tab:{id:tab,url:"https://chatgpt.com/"}});
 const outcome=p=>p.then(v=>({ok:true,v}),e=>({ok:false,code:e.diagnosticCode}));
 async function settled(p){let done=false,v;const t=p.then(x=>{v=x;done=true});for(let i=0;i<1000&&!done;i++)await Promise.resolve();if(!done)throw Error("Independent identity operation blocked");await t;return v}
 const arm=async tab=>{const a=await call(tab,"saveSettings",{revision:0,value:cfg});return call(tab,"arm",{revision:a.revision})};
 const a=await arm(1);pause(2);const pending=outcome(call(2,"read"));await started;
 check("unrelated active tab read survives stalled identity creation",(await settled(call(1,"read"))).enabled);
 check("unrelated authorization survives stalled identity creation",await settled(call(1,"authorize",{epoch:a.epoch,revision:a.revision})));
 ids[3]=reserved;const dup=await settled(call(3,"read"));check("pending identity is reserved before storage acknowledgement",!dup.enabled&&ids[3]!==reserved);
 forcedId=reserved;const count=writes;check("generated identity collision fails without overwriting claim",!(await settled(outcome(call(4,"read")))).ok&&writes===count);forcedId=null;
 const off=await settled(call(1,"stop"));check("unrelated durable Stop survives stalled identity write",!off.enabled);
 const removing=b.removed(2);check("closed tab rejects commands immediately",(await outcome(call(2,"read"))).code==="TAB_CLOSED");
 release();check("late identity acknowledgement cannot revive closed tab",!(await pending).ok);await removing;
 check("closed identity cleanup cannot revoke duplicate's record",!(await call(3,"read")).enabled&&ids[3]!==ids[2]);
 ids[5]="shared-unclaimed";ids[6]="shared-unclaimed";
 const [five,six]=await Promise.all([call(5,"read"),call(6,"read")]);
 check("concurrent duplicate claims remain exclusive",!five.enabled&&!six.enabled&&ids[5]!==ids[6]);
 const n=await arm(7);check("fresh tab can enable after stalled mutation settles",n.enabled);
 return R;
}
tests(createStore,createFirefoxBridge).then(r=>console.log(`${r.length} identity write isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
