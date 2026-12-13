"use strict";
const assert=require("node:assert/strict");
const {readPage,classifyPage}=require("../page-observer.js");
const {decide}=require("../core.js");
const {createDomEffects}=require("../page-actions.js");
const {createStore}=require("../store.js");
const settings={enabled:true,phase:"idle",startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
function el(attrs={},text=""){return {isConnected:true,tagName:"DIV",innerText:text,getClientRects:()=>[{}],closest:()=>null,getAttribute:k=>attrs[k]??null,querySelectorAll:()=>[]}}
function raw(pathname="/c/one",{search="",online=true,editors=1,composer=true,login=false}={}){
 const form=el(),editor=el(),wrap=el(),main=el(),u=el({"data-message-author-role":"user","data-message-id":"u"},"question"),a=el({"data-message-author-role":"assistant","data-message-id":"a"},"answer");
 editor.tagName="TEXTAREA";editor.value="";editor.closest=s=>composer&&s==="form"?form:null;
 wrap.querySelectorAll=()=>[el()];a.closest=s=>s.startsWith("[data-testid")?wrap:null;
 const doc={readyState:"complete",querySelector:s=>s==="main"?main:null,querySelectorAll:s=>s==="#prompt-textarea"?Array.from({length:editors},(_,i)=>i===0?editor:{...editor}):s==="main [data-message-author-role]"?[u,a]:s.includes("auth/login")&&login?[el()]:[]};
 return readPage(doc,{pathname,search,online,pageId:"doc:"+pathname,documentId:"doc",identity:()=>"editor"});
}
const obs=r=>classifyPage(r,settings);
const reason=r=>decide(settings,obs(r),0).reason;
assert.match(reason(raw("/c/one",{online:false})),/offline/);
assert.match(reason(raw("/settings")),/Unsupported/);
assert.match(reason(raw("/c/one",{login:true})),/sign-in/);
assert.match(reason(raw("/c/one",{editors:0})),/not found/);
assert.match(reason(raw("/c/one",{editors:2})),/Multiple visible/);
assert.equal(raw("/c/one",{composer:false}).composerKnown,true);
const scoped=raw("/g/g-p123/c/chat-1/");
assert.equal(scoped.conversationKey,"/g/g-p123/c/chat-1");
assert.equal(scoped.navigationAllowed,false);
const initial=decide(settings,obs(scoped),0);
assert.equal(decide(initial.state,obs(scoped),2000).action,"insert-repeat");
assert.equal(decide({...settings,phase:"response",deadline:1},{...obs(scoped),responseComplete:false},2).action,"wait");
assert.equal(raw("/g/g-p123/project").supported,false);
assert.equal(raw("/c/one",{search:"?temporary-chat=true"}).navigationTarget,"/?temporary-chat=true");
assert.equal(raw("/c/one",{search:"?temporary-chat=false"}).navigationAllowed,false);
const calls=[];
const temporary=raw("/c/one",{search:"?temporary-chat=true"});
const win={location:{origin:"https://chatgpt.com",assign:v=>calls.push(v)}};
assert.equal(createDomEffects({document:{},window:win,read:()=>temporary}).navigate(temporary),true);
assert.deepEqual(calls,["/?temporary-chat=true"]);
assert.equal(createDomEffects({document:{},window:win,read:()=>scoped}).navigate(scoped),false);
assert.equal(createDomEffects({document:{},window:win,read:()=>raw("/c/one")}).navigate(temporary),false);
(async()=>{
 const disk={};const store=createStore({storage:{async get(k){return {[k]:disk[k]}},async set(v){Object.assign(disk,v)}},makeId:()=>"lease"});
 let r=await store.saveSettings("tab",0,settings);r=await store.arm("tab",r.revision);
 r=await store.checkpoint("tab",r.epoch,r.revision,{phase:"verify",deadline:123,expectedKind:"repeat",operationPage:"p",intentConversation:scoped.conversationKey,intentUser:"u",intentAssistant:"a"});
 assert.equal(r.checkpoint.state.intentConversation,scoped.conversationKey);
 console.log("Startup diagnostics, scoped route isolation and explicit Temporary Chat navigation checks passed");
})().catch(e=>{console.error(e);process.exitCode=1});
