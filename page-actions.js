"use strict";
let adapterSequence=0;
function createInputScope(){
 let editor=null;
 return {run(target,fn){const previous=editor;editor=target;try{return fn()}finally{editor=previous}},
  owns(event){return !!editor&&event?.type==="beforeinput"&&event?.isTrusted===true&&typeof event.composedPath==="function"&&event.composedPath().includes(editor)}};
}
function createPageActions({read,classify,effects}){
 let op={},lastSignature=null,revision=0,manualInvalidated=false;
 const identity=++adapterSequence;
 function snapshot(prior){
  const raw=read();
  // Keep the comparison private; only the opaque revision leaves this adapter.
  const signature=JSON.stringify(raw);
  if(signature!==lastSignature){lastSignature=signature;revision++}
  let evidence=op;
  // Never restore draft ownership from a previous document.
  if(!manualInvalidated&&!op.submitted&&["verify","response"].includes(prior.phase)&&
     typeof prior.intentConversation==="string"&&prior.intentConversation===raw.conversationKey&&
     typeof prior.intentUser==="string"&&prior.intentUser&&raw.turnsKnown===true){
   const turns=raw.turns||[],i=turns.findIndex(t=>t.role==="user"&&t.id===prior.intentUser);
   const previous=turns[i+1],candidate=turns[i+2];
   const expected=prior.expectedKind==="start"?prior.startingPrompt:prior.repeatingPrompt;
   if(i>=0&&previous?.role==="assistant"&&previous.id===prior.intentAssistant&&
      candidate?.role==="user"&&candidate.text===expected&&
      turns.filter(t=>t.role==="user").at(-1)?.id===candidate.id){
    evidence={pageId:raw.pageId,composerKey:raw.composerKey,baselineKnown:true,
      baselineUserId:prior.intentUser,baselineAssistantId:prior.intentAssistant,submitted:true,owned:false};
   }
  }
  // A starter can move from home to a conversation without replacing the
  // document. Require the first matching user turn and the same document.
  if(op.submitted&&op.startedBlank&&op.documentId&&op.documentId===raw.documentId&&
     op.pageId!==raw.pageId&&raw.blankRoute===false&&raw.turnsKnown===true&&
     raw.turns?.[0]?.role==="user"&&raw.turns[0].text===prior.startingPrompt&&prior.expectedKind==="start"){
   evidence={...op,pageId:raw.pageId,composerKey:raw.composerKey};
  }
  // A confirmed starter may survive a subsequent reload in the exact same
  // conversation. It cannot be inferred from matching text in a new chat.
  const pinned=prior.phase==="response"&&prior.expectedKind==="start"&&typeof prior.acceptedStarterConversation==="string"&&typeof prior.acceptedStarterUser==="string";
  if(pinned){
   if(prior.acceptedStarterConversation===raw.conversationKey&&raw.turnsKnown===true&&raw.turns?.[0]?.role==="user"&&raw.turns[0].id===prior.acceptedStarterUser){
    evidence={pageId:raw.pageId,composerKey:raw.composerKey,documentId:raw.documentId,baselineKnown:true,baselineUserId:null,baselineAssistantId:null,submitted:true,owned:false,confirmedUserId:prior.acceptedStarterUser};
   }else evidence={};
  }
  const observed=classify({...raw,guardToken:identity+":"+revision},prior,evidence);
  // Once user activity has interrupted an operation, only previously verified
  // acceptance may survive, and only for the same user turn and document.
  if(evidence.confirmedUserId&&(observed.latestUserId!==evidence.confirmedUserId||raw.documentId!==evidence.documentId)){
   observed.accepted=false;
  }
  if(prior.phase==="response"&&(!observed.accepted||observed.latestAssistantId===evidence.baselineAssistantId))observed.responseComplete=false;
  return {raw,observed,evidence};
 }
 function observe(prior){return snapshot(prior).observed}
 function invalidate(prior){
  // Never transfer draft ownership or an unverified click across user activity.
  // Preserve only acceptance that is already visible before the intervention.
  let preserved={};
  if(prior&&["verify","response"].includes(prior.phase)){
   const {raw,observed:o,evidence}=snapshot(prior);
   if(o.accepted&&o.latestUserId&&raw.documentId){
    preserved={...evidence,documentId:raw.documentId,pageId:raw.pageId,composerKey:raw.composerKey,confirmedUserId:o.latestUserId,owned:false};
   }
  }
  op=preserved;manualInvalidated=true;revision++;lastSignature=null;
 }
 function prepareIntent(action,ctx){
  const clear={intentConversation:null,intentUser:null,intentAssistant:null};
  if(!["send-start","send-repeat","retry-send"].includes(action))return clear;
  const {raw,observed:o}=snapshot(ctx.prior);
  if(o.guardToken!==ctx.before.guardToken||!o.ownedDraft||!o.exactPrompt||
     o.newTurn!==false||!op.baselineKnown)throw Error("Submission evidence changed");
  if(typeof raw.conversationKey!=="string"||!raw.conversationKey||!op.baselineUserId||!op.baselineAssistantId)return clear;
  return {intentConversation:raw.conversationKey,intentUser:op.baselineUserId,intentAssistant:op.baselineAssistantId};
 }
 function execute(action,ctx){
  const {prior,next,settings,before}=ctx;
  const {raw,observed:o}=snapshot(prior);
  if(o.guardToken!==before.guardToken||!o.online||!o.supported||!o.authenticated||
     o.usageLimited||o.manualInteraction||o.attachment||raw.usageLimited!==false)return false;
  if(action==="new-chat"){
   if(o.navigationAllowed===false)return false;
   if(o.draft&&!o.ownedDraft&&!settings.replaceDraft)return false;
   if(o.busy!==false||!raw.pageLoaded||!raw.pageId)return false;
   // Navigation is an attempt; never declare a new chat opened here.
   return effects.navigate(raw);
  }
  if(o.busy!==false||!o.ready||!o.composerKey)return false;
  const kind=action.endsWith("-start")?"start":action.endsWith("-repeat")?"repeat":prior.expectedKind;
  if(!["start","repeat"].includes(kind))return false;
  const prompt=kind==="start"?settings.startingPrompt:settings.repeatingPrompt;
  if(typeof prompt!=="string"||!prompt.trim())return false;
  if(action==="insert-start"||action==="insert-repeat"){
   if(o.draft&&!o.ownedDraft&&!settings.replaceDraft)return false;
   if(next.operationPage!==o.pageId||next.expectedKind!==kind)return false;
   if(prior.phase==="idle"&&!(kind==="start"?o.blank:o.responseComplete))return false;
   const previous=op,previousInvalidation=manualInvalidated;
   manualInvalidated=false;
   op={pageId:o.pageId,composerKey:o.composerKey,documentId:raw.documentId,startedBlank:o.blank,
    baselineKnown:raw.turnsKnown===true,baselineUserId:o.latestUserId,baselineAssistantId:o.latestAssistantId,owned:false,submitted:false};
   const applied=effects.insert(prompt,raw,!!settings.replaceDraft||o.ownedDraft);
   if(applied===false){op=previous;manualInvalidated=previousInvalidation;return false}
   if(applied!==true)throw Error("Insertion outcome uncertain");
   const after=read();
   op.owned=after.pageId===op.pageId&&after.composerKey===op.composerKey&&after.draftText===prompt;
   return true;
  }
  if(action==="send-start"||action==="send-repeat"||action==="retry-send"){
   if(!o.sendReady||!o.exactPrompt||!o.ownedDraft||o.newTurn!==false||
      prior.operationPage!==o.pageId||prior.expectedKind!==kind||raw.draftText!==prompt)return false;
   if(action==="retry-send"&&!o.definiteSendFailure)return false;
   const previous=op;
   op={...op,submitted:true};
   const applied=effects.send(raw,prompt);
   if(applied===false){op=previous;return false}
   if(applied!==true)throw Error("Send outcome uncertain");
   return true;
  }
  return false;
 }
 return {observe,execute,prepareIntent,invalidate};
}
function createDomEffects({document,window,read,inputScope=createInputScope()}){
 const visible=e=>!!e&&e.isConnected&&e.getClientRects().length>0&&!e.closest("[hidden],[aria-hidden='true']");
 function targets(){
  const editors=Array.from(document.querySelectorAll("#prompt-textarea")).filter(visible);
  if(editors.length!==1)return {};
  const editor=editors[0],composer=editor.closest("form")||editor.closest("[data-type='unified-composer']");
  if(!composer||!(editor.tagName==="TEXTAREA"||editor.isContentEditable))return {};
  const buttons=Array.from(composer.querySelectorAll("button[data-testid='send-button']")).filter(visible);
  return {editor,button:buttons.length===1?buttons[0]:null};
 }
 function same(raw,latest){
  return latest.pageId===raw.pageId&&latest.documentId===raw.documentId&&latest.composerKey===raw.composerKey&&
    latest.pageLoaded===true&&latest.composerKnown===true&&latest.turnsKnown===true&&
    latest.online===true&&latest.supported===true&&latest.authenticated===true&&latest.usageLimited===false&&latest.attachment===false&&
    latest.manualInteraction!==true&&latest.draftText===raw.draftText&&
    latest.blankRoute===raw.blankRoute&&latest.completionMarker===raw.completionMarker&&
    latest.navigationAllowed===raw.navigationAllowed&&latest.navigationTarget===raw.navigationTarget&&
    latest.contextFull===raw.contextFull&&latest.error===raw.error&&
    JSON.stringify(latest.turns)===JSON.stringify(raw.turns);
 }
 function current(raw,requireSend=false){
  const latest=read();
  return same(raw,latest)&&latest.generating===false&&latest.error===false&&latest.contextFull===false&&(!requireSend||latest.sendEnabled===true);
 }
 return {
  insert(prompt,raw,replace){
   const {editor}=targets();
   if(!editor||!current(raw)||(raw.draftText&&!replace))return false;
   editor.focus();
   if(document.activeElement!==editor||!current(raw)||targets().editor!==editor)return false;
   if(editor.tagName==="TEXTAREA"){
    const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,"value")?.set;
    if(!setter)return false;
    setter.call(editor,prompt);
    editor.dispatchEvent(new window.InputEvent("input",{bubbles:true,inputType:"insertText",data:prompt}));
    return true;
   }
   const selection=document.getSelection();
   if(!selection||typeof document.execCommand!=="function")return false;
   const range=document.createRange();range.selectNodeContents(editor);
   selection.removeAllRanges();selection.addRange(range);
   // execCommand can report failure after modifying the DOM. Treat it as an
   // attempted effect and let observation determine the outcome.
   inputScope.run(editor,()=>document.execCommand("insertText",false,prompt));
   return true;
  },
  send(raw,prompt){
   const {editor,button}=targets();
   if(!editor||!button||!current(raw,true)||raw.draftText!==prompt||button.disabled||
      button.getAttribute("aria-disabled")==="true")return false;
   button.click();return true;
  },
  navigate(raw){
   const latest=read();
   if(!same(raw,latest)||latest.pageLoaded!==true||latest.generating!==false)return false;
   // Only the supported ChatGPT origin, not a user-supplied URL.
   if(!["https://chatgpt.com","https://chat.openai.com"].includes(window.location.origin))return false;
   if(latest.navigationAllowed===false)return false;
   const target=latest.navigationTarget===undefined?"/":latest.navigationTarget;
   if(!["/","/?temporary-chat=true"].includes(target))return false;
   window.location.assign(target);return true;
  }
 };
}
if(typeof module!=="undefined")module.exports={createPageActions,createDomEffects,createInputScope};
