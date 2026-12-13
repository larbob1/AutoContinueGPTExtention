"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {installToolbarStop}=require("../firefox-bridge.js");
const {findComposerTargets,readConversationTurns}=require("../page-observer.js");
const tab={id:7,url:"https://chatgpt.com/c/test"};
function toolbar({response=true,changed=false}={}){
 let reads=0;const calls=[];
 const api={action:{onClicked:{addListener(){}}},tabs:{
  get:async()=>{reads++;return changed&&reads>1?{...tab,url:"https://example.org/"}:tab},
  sendMessage:async(id,message,options)=>{calls.push({id,message,options});if(response==="missing")throw Error("No receiver");return response}
 }};
 const stop=installToolbarStop({api,bridge:{handle:async(message,sender)=>{calls.push({message,sender});return {enabled:false}}}});
 return {stop,calls};
}
test("toolbar routes only Stop to the current top-level supported tab",async()=>{
 const f=toolbar();assert.equal(await f.stop(tab),true);
 assert.deepEqual(f.calls,[{id:7,message:{channel:"autocontinue:toolbar:v1",type:"stop"},options:{frameId:0}}]);
 assert.equal(await f.stop({...tab,url:"https://example.org/"}),false);
 assert.equal(f.calls.length,1);
});
test("missing receiver falls back to authoritative Stop",async()=>{
 const f=toolbar({response:"missing"});assert.equal(await f.stop(tab),true);
 assert.deepEqual(f.calls[1],{message:{type:"stop"},sender:{tab,frameId:0,url:tab.url}});
});
test("changed origin is not eligible for fallback",async()=>{
 const f=toolbar({response:false,changed:true});assert.equal(await f.stop(tab),false);
 assert.equal(f.calls.length,1);
});
function node(attrs={},text=""){
 return {tagName:"DIV",isConnected:true,innerText:text,getClientRects:()=>[{}],getAttribute:k=>attrs[k]??null,closest:()=>null,querySelectorAll:()=>[]};
}
test("primary editor inside a historical message is not selected",()=>{
 const form=node(),editor=node();editor.tagName="TEXTAREA";
 editor.closest=s=>s.includes("data-message-author-role")?form:s==="form"?form:null;
 const doc={querySelectorAll:s=>s==="#prompt-textarea"?[editor]:[]};
 assert.equal(findComposerTargets(doc).editor,undefined);
});
test("modal preview is not counted as a conversation turn",()=>{
 const real=node({"data-message-author-role":"user","data-message-id":"u"},"real");
 const preview=node({"data-message-author-role":"user","data-message-id":"p"},"preview");
 preview.closest=s=>s.includes("[role='dialog']")?node():null;
 assert.deepEqual(readConversationTurns({querySelectorAll:()=>[real,preview]}).map(t=>t.id),["u"]);
});
