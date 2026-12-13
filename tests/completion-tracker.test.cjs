"use strict";
const assert=require("node:assert/strict");
const {createCompletionTracker,readPage,classifyPage}=require("../page-observer.js");
let now=0;
const track=createCompletionTracker(()=>now);
assert.equal(track("a"),false);now=2999;assert.equal(track("a"),false);
now=3000;assert.equal(track("a"),true);
assert.equal(track("changed"),false);now=6000;assert.equal(track("changed"),true);
assert.equal(track(null),false);assert.equal(track("changed"),false);
now=12000;assert.equal(track("changed"),false);
now=11999;assert.equal(track("changed"),false);
function node(attrs={},text=""){return {tagName:"DIV",isConnected:true,innerText:text,getClientRects:()=>[{}],getAttribute:k=>attrs[k]??null,closest:()=>null,querySelectorAll:()=>[]}}
const user=node({"data-message-author-role":"user","data-message-id":"u"},"question");
const answer=node({"data-message-author-role":"assistant","data-message-id":"a"},"answer");
const send=node();send.disabled=true;
let mode="idle",stream=false;
const form=node();form.querySelectorAll=s=>mode==="idle"&&s==="button[data-testid='send-button']"?[send]:mode==="voice"&&s==="button[data-testid='composer-speech-button']"?[send]:[];
const editor=node();editor.tagName="TEXTAREA";editor.value="";editor.closest=s=>s==="form"?form:null;
const doc={readyState:"complete",querySelector:s=>s==="main"?node():null,querySelectorAll:s=>s==="#prompt-textarea"?[editor]:s.includes("main [data-message-author-role]")?[user,answer]:stream&&s.includes(".result-streaming")?[node()]:[]};
now=0;
const env={pathname:"/c/test",pageId:"doc:/c/test",documentId:"doc",online:true,identity:()=>"editor",completionTracker:createCompletionTracker(()=>now)};
const read=()=>classifyPage(readPage(doc,env),{});
assert.equal(read().responseComplete,false);now=3000;assert.equal(read().responseComplete,true);
stream=true;assert.equal(read().busy,true);assert.equal(read().responseComplete,false);
stream=false;now=4000;assert.equal(read().responseComplete,false);
now=7000;assert.equal(read().responseComplete,true);
answer.innerText="changed";assert.equal(read().responseComplete,false);
now=10000;assert.equal(read().responseComplete,true);
mode="unknown";assert.equal(read().responseComplete,false);
mode="voice";assert.equal(read().responseComplete,false);now=13000;assert.equal(read().responseComplete,true);
// Explicit feedback controls may render before a response settles.
const marker=node();let feedback=true;
answer.querySelectorAll=s=>feedback&&s.includes("copy-turn-action-button")?[marker]:[];
mode="unknown";now=14000;env.completionTracker(null);
assert.equal(read().responseComplete,false);
now=16999;assert.equal(read().responseComplete,false);
now=17000;assert.equal(read().responseComplete,true);
// Positive composer busy evidence wins even with the feedback control present.
let busy=true;
form.getAttribute=k=>k==="aria-busy"&&busy?"true":null;
assert.equal(read().busy,true);assert.equal(read().responseComplete,false);
busy=false;now=18000;assert.equal(read().responseComplete,false);
now=21000;assert.equal(read().responseComplete,true);
// Changing the answer resets even the explicit-marker path.
answer.innerText="more text";assert.equal(read().responseComplete,false);
now=24000;assert.equal(read().responseComplete,true);
// Offline and manual interruptions require fresh completion stability.
env.online=false;assert.equal(read().responseComplete,false);
env.online=true;now=25000;assert.equal(read().responseComplete,false);
now=28000;assert.equal(read().responseComplete,true);
env.manualInteraction=true;assert.equal(read().responseComplete,false);
env.manualInteraction=false;now=29000;assert.equal(read().responseComplete,false);
now=32000;assert.equal(read().responseComplete,true);
// An active turn container also overrides apparent completion.
answer.getAttribute=k=>k==="aria-busy"?"true":k==="data-message-author-role"?"assistant":k==="data-message-id"?"a":null;
assert.equal(read().busy,true);assert.equal(read().responseComplete,false);
console.log("Completion stability, interruption and explicit busy evidence checks");
