"use strict";
const {classifyPage}=require("../page-observer.js");
function tests(classifyPage){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const raw={supported:true,authenticated:true,online:true,pageId:"p",composerKey:"e",composerKnown:true,pageLoaded:true,turnsKnown:true,blankRoute:false,generating:false,completionMarker:true,draftText:"",attachment:false,usageLimited:false};
 const prior={expectedKind:"repeat",repeatingPrompt:"next"};
 const u={role:"user",id:"u",text:"old"},a={role:"assistant",id:"a",text:"answer"},n={role:"user",id:"n",text:"next"},b={role:"assistant",id:"b",text:"new answer"},later={role:"user",id:"later",text:"next"};
 const op={pageId:"p",composerKey:"e",submitted:true,baselineKnown:true,baselineUserId:"u",baselineAssistantId:"a"};
 const observed=(turns,o=op)=>classifyPage({...raw,turns},prior,o);
 check("adjacent repeat accepted",observed([u,a,n,b]).accepted);
 const earlier={role:"assistant",id:"earlier",text:"Intermediate assistant message"};
 check("multiple assistant messages before baseline accepted",observed([u,earlier,a,n,b]).accepted);
 check("intervening user before baseline assistant rejected",!observed([u,{...u,id:"other"},a,n,b]).accepted);
 check("extra assistant after captured baseline rejected",!observed([u,a,earlier,n,b]).accepted);
 check("later identical user still cannot be attributed",!observed([u,earlier,a,n,b,later]).accepted);
 check("later identical repeat not attributed to original click",!observed([u,a,n,b,later]).accepted);
 check("intervening different prompt rejects later matching prompt",!observed([u,a,{...n,text:"different"},b,later]).accepted);
 check("missing baseline user rejected",!observed([a,n,b]).accepted);
 check("changed baseline assistant rejected",!observed([u,{...a,id:"changed"},n,b]).accepted);
 check("incomplete baseline rejected",!observed([u,a,n,b],{...op,baselineAssistantId:null}).accepted);
 const blank={...op,baselineUserId:null,baselineAssistantId:null};
 check("first matching starter accepted",observed([n,b],blank).accepted);
 check("later identical starter not accepted",!observed([n,b,later],blank).accepted);
 check("non-user first turn not accepted",!observed([a,n,b],blank).accepted);
 check("different document page not accepted",!observed([n,b],{...blank,pageId:"other"}).accepted);
 return R;
}
console.log(`${tests(classifyPage).length} adjacent submission checks passed`);
