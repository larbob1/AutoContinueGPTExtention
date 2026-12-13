"use strict";
const {decide}=require("../core.js");
function tests(decide){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const s={enabled:true,startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false,phase:"prepare",expectedKind:"start",operationPage:"p",deadline:61000,attempts:0};
 const o={pageId:"p",composerKey:"c",online:true,supported:true,authenticated:true,busy:false,ready:true,draft:true,ownedDraft:true,exactPrompt:true,sendReady:true,newTurn:false};
 const a=decide(s,o,103000);
 check("healthy expired preparation rechecks stability",a.action==="wait"&&a.state.phase==="prepare");
 const b=decide(a.state,o,104000);
 check("healthy expired preparation can send",b.action==="send-start"&&b.state.phase==="verify");
 check("no duplicate send while uncertain",decide(b.state,o,105000).action==="wait");
 const waiting=decide(s,{...o,sendReady:false},103000);
 check("unready expired composer retains owned draft without navigation",waiting.action==="wait"&&waiting.state.phase==="prepare");
 check("active generation cannot be discarded",decide(s,{...o,busy:true},103000).action==="wait");
 check("unknown generation cannot send",decide(s,{...o,busy:undefined},103000).action==="wait");
 check("manual draft remains protected",decide(s,{...o,ownedDraft:false},103000).action==="wait");
 check("usage hold blocks overdue send",decide(a.state,{...o,usageLimited:true},104000).state.serviceHold===true);
 check("new page invalidates prepared operation",decide(a.state,{...o,pageId:"different"},104000).state.phase==="idle");
 check("changed composer requires fresh stability",decide(a.state,{...o,composerKey:"different"},104000).action==="wait");
 check("repeat also survives scheduling wait",decide({...a.state,expectedKind:"repeat"},o,104000).action==="send-repeat");
 return R;
}
const results=tests(decide);console.log(`${results.length} preparation scheduling checks passed`);
