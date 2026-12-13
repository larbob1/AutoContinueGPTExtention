"use strict";
const {createStore}=require("../store.js");
async function tests(createStore){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let seq=0,now=1000,writes=0;const disk={},cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const s=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>{writes++;Object.assign(disk,JSON.parse(JSON.stringify(v)))}},makeId:()=>"id-"+(++seq),clock:()=>now});
 let r=await s.saveSettings("tab",0,cfg);r=await s.arm("tab",r.revision);
 r=await s.checkpoint("tab",r.epoch,r.revision,{phase:"verify",expectedKind:"start",operationPage:"home",deadline:100000});
 const pin={phase:"response",expectedKind:"start",deadline:100000,acceptedStarterConversation:"/c/one",acceptedStarterUser:"u1"};
 let localRejected=false;try{await s.checkpoint("tab",r.epoch,r.revision,{...pin,acceptedStarterUser:"local-turn:doc:1"})}catch{localRejected=true}
 check("document-local starter cannot be pinned across reload",localRejected);
 r=await s.checkpoint("tab",r.epoch,r.revision,pin);
 const baseline=writes,rev=r.revision;
 async function reject(name,v){let denied=false;try{await s.checkpoint("tab",r.epoch,rev,v)}catch{denied=true}check(name,denied&&writes===baseline)}
 await reject("omitting both pinned fields rejected",{phase:"response",expectedKind:"start",deadline:100000});
 await reject("explicit null pair rejected",{...pin,acceptedStarterConversation:null,acceptedStarterUser:null});
 await reject("one missing field rejected",{...pin,acceptedStarterUser:null});
 await reject("changing conversation rejected",{...pin,acceptedStarterConversation:"/c/two"});
 await reject("changing user ID rejected",{...pin,acceptedStarterUser:"u2"});
 await reject("changing operation type cannot erase pin",{phase:"response",expectedKind:"repeat",deadline:100000});
 const same=await s.read("tab");check("failed changes leave checkpoint and revision intact",same.revision===rev&&same.checkpoint.state.acceptedStarterUser==="u1");
 r=await s.checkpoint("tab",r.epoch,r.revision,{...pin,stableKey:"ready",serviceHold:true});check("valid same-response update preserves pin",r.checkpoint.state.acceptedStarterConversation==="/c/one"&&r.checkpoint.state.serviceHold===true);
 now+=1000;r=await s.checkpoint("tab",r.epoch,r.revision,{phase:"idle",completedAssistantId:"a1"});check("response completion legitimately clears pin",r.progress.sequence===1&&r.checkpoint.state.acceptedStarterUser===undefined);
 r=await s.checkpoint("tab",r.epoch,r.revision,{phase:"verify",expectedKind:"start",operationPage:"new-home",deadline:100000});
 r=await s.checkpoint("tab",r.epoch,r.revision,{...pin,acceptedStarterConversation:"/c/two",acceptedStarterUser:"u2"});check("new verified starter can use new identity",r.checkpoint.state.acceptedStarterUser==="u2");
 r=await s.stop("tab");check("Stop clears entire checkpoint",r.checkpoint===null&&!r.enabled);
 return R;
}
tests(createStore).then(r=>console.log(`${r.length} accepted starter pin integrity checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
