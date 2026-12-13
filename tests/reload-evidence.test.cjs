"use strict";
const {createPageActions}=require("../page-actions.js");
const {classifyPage}=require("../page-observer.js");
const {createStore}=require("../store.js");
async function tests(createPageActions,classifyPage,createStore){
 const results=[],check=(n,v)=>{if(!v)throw Error(n);results.push(n)};
 const settings={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const u={role:"user",id:"u0",text:"old"},a={role:"assistant",id:"a0",text:"old answer"},n={role:"user",id:"u1",text:"next"},done={role:"assistant",id:"a1",text:"new answer"};
 let raw={supported:true,authenticated:true,online:true,pageId:"p",documentId:"doc",conversationKey:"/c/one",composerKey:"e",composerKnown:true,pageLoaded:true,turnsKnown:true,turns:[u,a],blankRoute:false,generating:false,completionMarker:true,draftText:"",sendEnabled:false,attachment:false,usageLimited:false};
 let sends=0,seq=0;const disk={};
 const storage={async get(k){return {[k]:disk[k]}},async set(v){Object.assign(disk,JSON.parse(JSON.stringify(v)))}};
 const makeStore=()=>createStore({storage,makeId:()=>"id-"+(++seq),clock:()=>1000});
 const make=()=>createPageActions({read:()=>JSON.parse(JSON.stringify(raw)),classify:classifyPage,effects:{insert(p){raw.draftText=p;raw.sendEnabled=true;return true},send(){sends++;return true},navigate(){return true}}});
 const idle={...settings,phase:"idle"},prep={...settings,phase:"prepare",expectedKind:"repeat",operationPage:"p"},verify={...prep,phase:"verify",deadline:100000};
 let adapter=make();
 check("existing conversation insertion",adapter.execute("insert-repeat",{prior:idle,next:prep,settings,before:adapter.observe(idle)}));
 const intent=adapter.prepareIntent("send-repeat",{prior:prep,before:adapter.observe(prep)});
 check("intent captures baseline identifiers",intent.intentUser==="u0"&&intent.intentAssistant==="a0"&&intent.intentConversation==="/c/one");
 check("intent contains no prompt text",!Object.values(intent).includes("next"));
 const s=makeStore();let rec=await s.saveSettings("tab",0,settings);rec=await s.arm("tab",rec.revision);
 rec=await s.checkpoint("tab",rec.epoch,rec.revision,{...verify,...intent});
 const restored={...settings,...(await makeStore().read("tab")).checkpoint.state};
 check("intent survives storage restart",restored.intentUser==="u0");
 let rejected=false;try{await s.checkpoint("tab",rec.epoch,rec.revision,{...verify,intentConversation:"/c/one"})}catch{rejected=true}
 check("incomplete intent rejected",rejected);
 rejected=false;try{await s.checkpoint("tab",rec.epoch,rec.revision,{...verify,...intent,intentUser:"local-turn:old-document:1"})}catch{rejected=true}
 check("local DOM identity cannot be persisted as durable submission evidence",rejected);
 check("send attempt occurs",adapter.execute("send-repeat",{prior:prep,next:restored,settings,before:adapter.observe(prep)})&&sends===1);
 raw={...raw,documentId:"new-doc",pageId:"p-reload",composerKey:"new-e",draftText:"",turns:[u,a,n],generating:true,completionMarker:false};
 adapter=make();
 check("reloaded same conversation verifies submission",adapter.observe(restored).accepted);
 check("reload does not resend",sends===1);
 check("reload never owns draft",!adapter.observe(restored).ownedDraft);
 raw.turns=[u,a,n,done];raw.generating=false;raw.completionMarker=true;
 check("new response after reload verifies completion",adapter.observe({...restored,phase:"response"}).responseComplete);
 const intermediate={role:"assistant",id:"intermediate",text:"Intermediate response"};
 raw.turns=[u,intermediate,a,n,done];check("reload accepts baseline containing multiple assistant messages",adapter.observe(restored).accepted);
 raw.turns=[u,{...u,id:"intervening"},a,n,done];check("reload rejects intervening user in captured baseline",!adapter.observe(restored).accepted);
 raw.turns=[u,a,intermediate,n,done];check("reload rejects changed final baseline assistant",!adapter.observe(restored).accepted);
 raw.turns=[u,a];check("old response not new completion",!adapter.observe({...restored,phase:"response"}).responseComplete);
 raw.turns=[u,a,n,done];raw.conversationKey="/c/other";check("other conversation cannot confirm send",!adapter.observe(restored).accepted);
 raw.conversationKey="/c/one";raw.turns=[n,done];check("missing baseline fails closed",!adapter.observe(restored).accepted);
 raw.turns=[u,a,{...n,text:"different"},done];check("different prompt fails closed",!adapter.observe(restored).accepted);
 raw.turns=[u,a,n,done,{...n,id:"u2"}];check("intervening user turn fails closed",!adapter.observe(restored).accepted);
 raw.turns=[u,a,n,done];check("no durable intent fails closed",!adapter.observe(verify).accepted);
 check("new navigation clears old intent",adapter.prepareIntent("new-chat",{}).intentConversation===null);
 return results;
}
tests(createPageActions,classifyPage,createStore).then(r=>console.log(`${r.length} reload checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
