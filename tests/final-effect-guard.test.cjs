"use strict";
const {createDomEffects}=require("../page-actions.js");
async function tests(createDomEffects){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const initial={pageId:"p",documentId:"doc",composerKey:"editor",pageLoaded:true,composerKnown:true,turnsKnown:true,online:true,supported:true,authenticated:true,usageLimited:false,attachment:false,manualInteraction:false,draftText:"next",blankRoute:false,completionMarker:true,contextFull:false,error:false,turns:[{role:"user",id:"u",text:"question"},{role:"assistant",id:"a",text:"answer"}],generating:false,sendEnabled:true};
 function fixture(patch={},focusPatch={}){
  let latest={...initial,...patch},clicks=0,nav=0,edits=0;
  const base={isConnected:true,getClientRects:()=>[{}],closest:()=>null,getAttribute:()=>null};
  const button={...base,disabled:false,click(){clicks++}};
  const form={querySelectorAll:()=>[button]};
  const editor={...base,tagName:"DIV",isContentEditable:true,closest:s=>s==="form"?form:null,focus(){document.activeElement=editor;latest={...latest,...focusPatch}}};
  const document={querySelectorAll:()=>[editor],activeElement:null,getSelection:()=>({removeAllRanges(){},addRange(){}}),createRange:()=>({selectNodeContents(){}}),execCommand(){edits++}};
  const window={location:{origin:"https://chatgpt.com",assign(){nav++}}};
  const effects=createDomEffects({document,window,read:()=>latest});
  return {effects,counts:()=>({clicks,nav,edits})};
 }
 let f=fixture();check("stable final send allowed",f.effects.send(initial,"next")&&f.counts().clicks===1);
 for(const [name,patch] of [["error",{error:true}],["conversation end",{contextFull:true}],["unknown turn identity",{turnsKnown:false}],["changed turn text",{turns:[{...initial.turns[0],text:"edited"},initial.turns[1]]}],["document replacement",{documentId:"other"}],["lost send readiness",{sendEnabled:false}],["loading",{pageLoaded:false}],["active generation",{generating:true}]]){
  f=fixture(patch);check(name+" rejects final click",!f.effects.send(initial,"next")&&f.counts().clicks===0);
 }
 f=fixture({}, {error:true});check("focus-triggered error blocks edit",!f.effects.insert("new",initial,true)&&f.counts().edits===0);
 f=fixture({}, {turns:[...initial.turns,{role:"user",id:"new",text:"manual"}]});check("focus-triggered new turn blocks edit",!f.effects.insert("new",initial,true)&&f.counts().edits===0);
 f=fixture();check("stable edit allowed",f.effects.insert("new",initial,true)&&f.counts().edits===1);
 f=fixture({completionMarker:false});check("navigation refuses changed completion evidence",!f.effects.navigate(initial)&&f.counts().nav===0);
 f=fixture();check("stable navigation allowed",f.effects.navigate(initial)&&f.counts().nav===1);
 return R;
}
tests(createDomEffects).then(r=>console.log(`${r.length} final effect checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
