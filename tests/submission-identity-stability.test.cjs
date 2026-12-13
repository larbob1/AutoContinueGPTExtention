"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createPageActions}=require("../page-actions.js");
const {classifyPage,readConversationTurns}=require("../page-observer.js");
const settings={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
const idle={...settings,phase:"idle"};
const prep={...settings,phase:"prepare",expectedKind:"repeat",operationPage:"page"};
const verify={...prep,phase:"verify"};
const response={...verify,phase:"response"};
const u={role:"user",id:"u",text:"question"};
const a={role:"assistant",id:"a",text:"answer"};
const next={role:"user",id:"n",text:"next"};
const answer={role:"assistant",id:"b",text:"new answer"};
function fixture(){
 const raw={supported:true,authenticated:true,online:true,pageId:"page",documentId:"doc",conversationKey:"/c/one",composerKey:"editor",composerKnown:true,pageLoaded:true,turnsKnown:true,turns:[u,a],blankRoute:false,generating:false,completionMarker:true,draftText:"",sendEnabled:false,attachment:false,usageLimited:false};
 const actions=createPageActions({read:()=>structuredClone(raw),classify:classifyPage,effects:{insert(p){raw.draftText=p;raw.sendEnabled=true;return true},send(){return true}}});
 assert.equal(actions.execute("insert-repeat",{prior:idle,next:prep,settings,before:actions.observe(idle)}),true);
 assert.equal(actions.execute("send-repeat",{prior:prep,next:verify,settings,before:actions.observe(prep)}),true);
 return {raw,actions};
}
test("previously observed acceptance survives removal of older history",()=>{
 const {raw,actions}=fixture();
 raw.turns=[u,a,next];raw.draftText="";raw.generating=true;raw.completionMarker=false;
 assert.equal(actions.observe(verify).accepted,true);
 raw.turns=[next,answer];raw.generating=false;raw.completionMarker=true;
 const observed=actions.observe(response);
 assert.equal(observed.accepted,true);
 assert.equal(observed.responseComplete,true);
 assert.equal(observed.ownedDraft,false);
});
test("exact locally attempted submission survives historical virtualization with new response evidence",()=>{
 const {raw,actions}=fixture();
 raw.turns=[next,answer];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,true);
});
test("new matching turn without response evidence cannot substitute for missing history",()=>{
 const {raw,actions}=fixture();
 raw.turns=[next];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,false);
});
test("intervening assistant blocks do not prevent acceptance of the one new local submission",()=>{
 const {raw,actions}=fixture();
 raw.turns=[u,a,{role:"assistant",id:"extra",text:"extra block"},next,answer];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,true);
});
test("multiple unseen user turns remain ambiguous",()=>{
 const {raw,actions}=fixture();
 raw.turns=[u,a,{role:"user",id:"other",text:"other"},next,answer];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,false);
});
test("confirmed identity is not transferable to another message or document",()=>{
 const {raw,actions}=fixture();
 raw.turns=[u,a,next,answer];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,true);
 raw.turns=[next,answer,{...next,id:"later"},{...answer,id:"later-answer"}];
 assert.equal(actions.observe(response).accepted,false);
 assert.equal(actions.observe(response).responseComplete,false);
 raw.turns=[next,answer];raw.documentId="replacement";
 assert.equal(actions.observe(response).accepted,false);
 assert.equal(actions.observe(response).responseComplete,false);
});
test("new draft and changed user text do not confirm pinned acceptance",()=>{
 const {raw,actions}=fixture();
 raw.turns=[u,a,next,answer];raw.draftText="";
 assert.equal(actions.observe(verify).accepted,true);
 raw.turns=[next,answer];raw.draftText="manual";
 assert.equal(actions.observe(response).accepted,false);
 raw.draftText="";raw.turns=[{...next,text:"edited"},answer];
 assert.equal(actions.observe(response).accepted,false);
});
function node(attrs={},text="",container=null){
 return {isConnected:true,tagName:"DIV",innerText:text,getClientRects:()=>[{}],getAttribute:k=>attrs[k]??null,
  closest:s=>s==="[data-testid^='conversation-turn-']"?container:null,querySelectorAll:()=>[]};
}
test("duplicate selector wrappers within one physical turn collapse, separate turns do not",()=>{
 const wrap=node(),other=node();
 const one=node({"data-message-author-role":"user","data-message-id":"u"},"next",wrap);
 const two=node({"data-conversation-role":"user","data-message-id":"u"},"next",wrap);
 const separate=node({"data-message-author-role":"user","data-message-id":"u"},"next",other);
 const changed=node({"data-conversation-role":"user","data-message-id":"u"},"different",wrap);
 const ids=new WeakMap();let seq=0;
 const identity=e=>{if(!ids.has(e))ids.set(e,"id-"+(++seq));return ids.get(e)};
 const read=nodes=>readConversationTurns({querySelectorAll:()=>nodes},identity);
 assert.deepEqual(read([one,two]).map(t=>[t.role,t.id,t.text]),[["user","u","next"]]);
 const distinct=read([one,two,separate]);assert.equal(distinct.length,2);
 assert.notEqual(distinct[0].id,distinct[1].id);
 assert.equal(read([one,changed]).length,2);
});
