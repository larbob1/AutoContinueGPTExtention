"use strict";
const assert=require("node:assert/strict");
const {readConversationTurns,readPage,classifyPage}=require("../page-observer.js");
const {decide}=require("../core.js");
function node(attrs={},text="",parentElement=null){
 return {tagName:"DIV",isConnected:true,parentElement,innerText:text,getClientRects:()=>[{}],getAttribute:k=>attrs[k]??null,closest:s=>s==="[data-message-id]"&&parentElement?.getAttribute("data-message-id")?parentElement:s==="article[data-turn]"?parentElement:null,querySelectorAll:()=>[]}
}
const userWrap=node({"data-turn":"user","data-message-id":"u"},"question");
const assistantWrap=node({"data-turn":"assistant","data-message-id":"a"},"answer");
const user=node({"data-conversation-role":"user"},"question",userWrap);
const assistant=node({"data-conversation-role":"assistant"},"answer",assistantWrap);
const button=node();
assistantWrap.querySelectorAll=s=>s.includes("Copy response")?[button]:[];
const form=node(),editor=node();editor.tagName="TEXTAREA";editor.value="";editor.closest=s=>s==="form"?form:null;
const doc={readyState:"interactive",querySelector:s=>s==="main"?node():null,querySelectorAll:s=>s==="#prompt-textarea"?[editor]:s.includes("main [data-conversation-role")?[userWrap,user,assistantWrap,assistant]:[]};
const env={pathname:"/c/test",pageId:"doc:/c/test",documentId:"doc",online:true,identity:()=>"editor"};
const state={enabled:true,phase:"idle",startingPrompt:"start",repeatingPrompt:"great lets continue"};
assert.deepEqual(readConversationTurns(doc).map(({role,id})=>[role,id]),[["user","u"],["assistant","a"]]);
const actual=node({}, "Actual message"),label=node({}, "Decorative label");
userWrap.querySelectorAll=s=>s.includes("data-message-author-role")?[user]:[];
user.querySelectorAll=s=>s==="[data-message-content]"?[actual]:s===".whitespace-pre-wrap"?[label]:[];
assert.equal(readConversationTurns(doc)[0].text,"Actual message");
userWrap.querySelectorAll=()=>[];user.querySelectorAll=()=>[];
let raw=readPage(doc,env),obs=classifyPage(raw,state);
assert.equal(obs.responseComplete,true);
let d=decide(state,obs,0);
assert.equal(decide(d.state,obs,2000).action,"insert-repeat");
const streamDoc={...doc,querySelectorAll:s=>s.includes(".result-streaming")?[node()]:doc.querySelectorAll(s)};
obs=classifyPage(readPage(streamDoc,env),state);
assert.equal(obs.busy,true);assert.equal(decide(state,obs,0).action,"wait");
assistantWrap.querySelectorAll=()=>[];
obs=classifyPage(readPage(doc,env),state);
assert.equal(obs.busy,undefined);assert.match(decide(state,obs,0).reason,/idle composer or response completion/);
console.log("Alternate conversation roles, nested identity, completion controls and active streaming checks passed");
