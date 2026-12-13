"use strict";
const {readPage,classifyPage}=require("../page-observer.js");
async function tests(readPage,classifyPage){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const env={pathname:"/c/test",online:true,pageId:"doc:/c/test",documentId:"doc",identity:()=>"editor",manualInteraction:false};
 function node(attrs={},txt="",shown=true){return {isConnected:true,tagName:"DIV",innerText:txt,getClientRects:()=>shown?[{}]:[],closest:()=>null,getAttribute:k=>attrs[k]??null,querySelectorAll:()=>[]}}
 function fixture({stop=false,hiddenStop=false,role="assistant",empty=false,duplicate=false,missingId=false,marker=true,composer=true,withUser=true}={}){
  const markerNode=node(),wrap=node();wrap.querySelectorAll=s=>s.includes("copy-turn-action-button")&&marker?[markerNode]:[];
  const user=node({"data-message-author-role":"user","data-message-id":"u"},"question");
  const last=node({"data-message-author-role":role,"data-message-id":missingId?null:duplicate?"u":"a"},empty?"":"answer");last.closest=s=>s.startsWith("[data-testid")?wrap:null;
  const form=node(),editor=node();editor.tagName="TEXTAREA";editor.value="";editor.closest=s=>s==="form"?form:null;
  const stopNode=node({}, "",!hiddenStop);
  const main=node(),nodes=withUser?[user,last]:[last];
  const document={readyState:"complete",querySelector:s=>s==="main"?main:null,querySelectorAll:s=>s==="#prompt-textarea"?(composer?[editor]:[]):s==="main [data-message-author-role]"?nodes:s==="button[data-testid='stop-button']"?(stop||hiddenStop?[stopNode]:[]):[]};
  return readPage(document,env);
 }
 const prior={expectedKind:"repeat",repeatingPrompt:"next"};
 let v=fixture();check("identified completed assistant permits idle",v.generating===false&&v.completionMarker&&classifyPage(v,prior).responseComplete);
 v=fixture({stop:true});check("stop outside composer takes precedence over completion",v.generating===true&&!classifyPage(v,prior).responseComplete);
 v=fixture({stop:true,composer:false});check("global stop survives missing composer",v.generating===true);
 v=fixture({hiddenStop:true});check("hidden stop control is not active",v.generating===false);
 v=fixture({role:"user"});check("user copy action is not assistant completion",v.generating===undefined&&!v.completionMarker);
 v=fixture({empty:true});check("empty assistant is not completion",v.generating===undefined);
 v=fixture({duplicate:true});check("duplicate message ids do not establish idle",v.generating===undefined&&!v.turnsKnown);
 v=fixture({missingId:true});check("missing message identity does not establish idle",v.generating===undefined&&!v.turnsKnown);
 v=fixture({marker:false});check("missing completion control leaves state unknown",v.generating===undefined);
 v=fixture({withUser:false});check("assistant without preceding user does not establish idle",v.generating===undefined);
 return R;
}
tests(readPage,classifyPage).then(r=>console.log(`${r.length} DOM readiness checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
