"use strict";
let adapterSequence=0;
const resolveComposerTargets=typeof module!=="undefined"&&module.exports?require("./page-observer.js").findComposerTargets:findComposerTargets;
const resolveSubmissionCandidate=typeof module!=="undefined"&&module.exports?require("./page-observer.js").submissionCandidate:submissionCandidate;
const matchRenderedPrompt=typeof module!=="undefined"&&module.exports?require("./page-observer.js").renderedPromptMatches:renderedPromptMatches;
// Exact snapshots are retained where needed to attribute a click or a
// rejection. The normal action guard compares the current turn pair.
function sameTurnEvidence(a,b){
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
 return a.every((t,i)=>t?.role===b[i]?.role&&t?.id===b[i]?.id&&t?.text===b[i]?.text);
}
function activeTurnEvidence(turns){
 if(!Array.isArray(turns))return null;
 const user=turns.findLast(t=>t?.role==="user");
 const assistant=turns.findLast(t=>t?.role==="assistant");
 return [user,assistant,turns.at(-1)].filter(Boolean);
}
function sameActiveTurnEvidence(a,b){
 return sameTurnEvidence(activeTurnEvidence(a),activeTurnEvidence(b));
}
function copyTurnEvidence(turns){
 return Array.isArray(turns)?turns.map(t=>({role:t?.role,id:t?.id,text:t?.text})):null;
}
function createInputScope(){
 let editor=null;
 return {run(target,fn){const previous=editor;editor=target;try{return fn()}finally{editor=previous}},
  owns(event){return !!editor&&event?.type==="beforeinput"&&event?.isTrusted===true&&typeof event.composedPath==="function"&&event.composedPath().includes(editor)}};
}
function createPageActions({read,classify,effects,clock=Date.now}){
 let op={},lastSignature=null,revision=0,manualInvalidated=false,navigationFailure=null;
 const identity=++adapterSequence;
 function snapshot(prior){
  const raw=read();
  // Keep the comparison private; only the opaque revision leaves this adapter.
  const {turns,...rest}=raw;
  const signature=JSON.stringify(rest);
  if(!lastSignature||signature!==lastSignature.metadata||!sameActiveTurnEvidence(turns,lastSignature.turns)){
   lastSignature={metadata:signature,turns:copyTurnEvidence(activeTurnEvidence(turns))};revision++;
  }
  // Reconcile a delayed site-side editor update only for our own recent
  // insertion into an empty composer, on the exact unchanged baseline.
  // Trusted composer input invalidates the operation before this can run.
  if(op.pendingInsertion){
   const pending=op.pendingInsertion,now=clock();
   const expected=prior.expectedKind==="start"?prior.startingPrompt:prior.repeatingPrompt;
   const same=prior.phase==="prepare"&&prior.operationPage===op.pageId&&
    expected===pending.prompt&&!manualInvalidated&&Number.isFinite(now)&&now>=pending.at&&now-pending.at<=15000&&
    raw.pageId===op.pageId&&raw.documentId===op.documentId&&raw.composerKey===op.composerKey&&
    raw.online===true&&raw.supported===true&&raw.authenticated===true&&raw.pageLoaded===true&&raw.turnsKnown===true&&
    raw.generating===false&&raw.usageLimited===false&&raw.attachment===false&&!raw.manualInteraction&&!raw.error&&!raw.contextFull&&
    sameActiveTurnEvidence(raw.turns,pending.turns);
   if(!same||raw.draftText!==""&&raw.draftText!==expected)delete op.pendingInsertion;
   else if(raw.draftText===expected){op.owned=true;delete op.pendingInsertion}
  }
  let evidence=op;
  // An in-memory operation cannot be used on a different document, even
  // when a test adapter or route happens to reuse a page identifier.
  if(op.documentId&&op.documentId!==raw.documentId)evidence={};
  // Never restore draft ownership from a previous document.
  if(!manualInvalidated&&!op.submitted&&["verify","response"].includes(prior.phase)&&
     typeof prior.intentConversation==="string"&&prior.intentConversation===raw.conversationKey&&
     typeof prior.intentUser==="string"&&prior.intentUser&&!prior.intentUser.startsWith("local-turn:")&&
     typeof prior.intentAssistant==="string"&&!prior.intentAssistant.startsWith("local-turn:")&&raw.turnsKnown===true){
   const turns=raw.turns||[],candidate=resolveSubmissionCandidate(turns,prior.intentUser,prior.intentAssistant);
   const expected=prior.expectedKind==="start"?prior.startingPrompt:prior.repeatingPrompt;
   if(candidate?.role==="user"&&matchRenderedPrompt(candidate.text,expected)&&
      turns.filter(t=>t.role==="user").at(-1)?.id===candidate.id){
    evidence={pageId:raw.pageId,composerKey:raw.composerKey,baselineKnown:true,
      baselineUserId:prior.intentUser,baselineAssistantId:prior.intentAssistant,submitted:true,owned:false};
   }
  }
  // A starter can move from home to a conversation without replacing the
  // document. Require the first matching user turn and the same document.
  if(op.submitted&&op.startedBlank&&op.documentId&&op.documentId===raw.documentId&&
     op.pageId!==raw.pageId&&raw.blankRoute===false&&raw.turnsKnown===true&&
     raw.turns?.[0]?.role==="user"&&matchRenderedPrompt(raw.turns[0].text,prior.startingPrompt)&&prior.expectedKind==="start"){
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
  // A newly visible, explicitly scoped non-delivery notice is only useful
  // for this exact click and unchanged, owned draft. Never infer rejection
  // from a generic error, timeout, old notice, or a replaced document.
  const attempt=op.sendAttempt;
  let submitRejected=false;
  if(attempt){
   const now=clock();
   const same=prior.phase==="verify"&&!manualInvalidated&&op.submitted&&op.owned&&
    Number.isFinite(now)&&Number.isFinite(attempt.at)&&now>=attempt.at&&now-attempt.at<=30000&&
    raw.documentId===op.documentId&&raw.pageId===op.pageId&&raw.composerKey===op.composerKey&&
    raw.online===true&&raw.supported===true&&raw.authenticated===true&&raw.pageLoaded===true&&
    raw.turnsKnown===true&&raw.generating!==true&&raw.attachment===false&&raw.usageLimited===false&&
    !raw.manualInteraction&&!raw.contextFull&&!raw.error&&
    raw.draftText===attempt.prompt&&sameTurnEvidence(raw.turns,attempt.turns);
   if(!same)delete op.sendAttempt;
   // A settling response marker can temporarily make idle state unknown.
   // Retain the local attempt only; never classify failure until idle and
   // the enabled Send control are positively confirmed.
   else submitRejected=raw.generating===false&&raw.sendEnabled===true&&Array.isArray(raw.sendRejectionKeys)&&raw.sendRejectionKeys.some(key=>!attempt.previousKeys.includes(key));
  }
  let navigationRejected=false;
  if(navigationFailure){
   const same=prior.phase==="recover"&&!manualInvalidated&&
    prior.recoveryPage===navigationFailure.pageId&&raw.pageId===navigationFailure.pageId&&
    raw.documentId===navigationFailure.documentId&&raw.composerKey===navigationFailure.composerKey&&
    raw.navigationTarget===navigationFailure.target&&raw.draftText===navigationFailure.draft&&
    raw.turnsKnown===true&&sameTurnEvidence(raw.turns,navigationFailure.turns)&&
    raw.online===true&&raw.supported===true&&raw.authenticated===true&&raw.pageLoaded===true&&
    raw.generating===false&&raw.attachment===false&&raw.usageLimited===false&&!raw.manualInteraction;
   if(!same)navigationFailure=null;
   else navigationRejected=true;
  }
  const observed=classify({...raw,submitRejected,navigationRejected,guardToken:identity+":"+revision},prior,evidence);
  // Once user activity has interrupted an operation, only previously verified
  // acceptance may survive, and only for the same user turn and document.
  if(evidence.confirmedUserId&&(observed.latestUserId!==evidence.confirmedUserId||raw.documentId!==evidence.documentId)){
   observed.accepted=false;
  }
  if(prior.phase==="response"&&(!observed.accepted||observed.latestAssistantId===evidence.baselineAssistantId))observed.responseComplete=false;
  // Once exact adjacent acceptance has been observed for our own local
  // operation, retain that user ID. Older turns can subsequently disappear
  // from the rendered transcript without losing already-proved acceptance.
  // This never relaxes first acceptance or restores an unverified click.
  if(["verify","response"].includes(prior.phase)&&observed.accepted&&
     op.submitted&&op.documentId&&op.documentId===raw.documentId&&
     observed.latestUserId&&evidence.submitted&&(!op.confirmedUserId||op.confirmedUserId===observed.latestUserId)){
   op={...op,pageId:raw.pageId,composerKey:raw.composerKey,
    startedBlank:op.startedBlank&&raw.blankRoute===true,
    confirmedUserId:observed.latestUserId,owned:false};
   delete op.sendAttempt;
  }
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
  op=preserved;navigationFailure=null;manualInvalidated=true;revision++;lastSignature=null;
 }
 function prepareIntent(action,ctx){
  const clear={intentConversation:null,intentUser:null,intentAssistant:null};
  if(!["send-start","send-repeat","retry-send"].includes(action))return clear;
  const {raw,observed:o}=snapshot(ctx.prior);
  if(o.guardToken!==ctx.before.guardToken||!o.ownedDraft||!o.exactPrompt||
     o.newTurn!==false||!op.baselineKnown)throw Error("Submission evidence changed");
  if(typeof raw.conversationKey!=="string"||!raw.conversationKey||!op.baselineUserId||!op.baselineAssistantId||
     [op.baselineUserId,op.baselineAssistantId].some(id=>id.startsWith("local-turn:")))return clear;
  return {intentConversation:raw.conversationKey,intentUser:op.baselineUserId,intentAssistant:op.baselineAssistantId};
 }
 function execute(action,ctx){
  const {prior,next,settings,before}=ctx;
  const {raw,observed:o}=snapshot(prior);
  if(o.guardToken!==before.guardToken||!o.online||!o.supported||!o.authenticated||
     o.usageLimited||o.manualInteraction||o.attachment||raw.usageLimited!==false)return false;
  if(action==="new-chat"){
   if(prior.phase==="recover"&&(o.recoveryFailed!==true||prior.recoveryPage!==raw.pageId))return false;
   if(o.navigationAllowed===false)return false;
   if(o.draft&&!o.ownedDraft&&!settings.replaceDraft)return false;
   if(o.busy!==false||!raw.pageLoaded||!raw.pageId)return false;
   // Navigation is an attempt; never declare a new chat opened here.
   // A synchronous browser rejection is distinct from an uncertain redirect.
   const applied=effects.navigate(raw);
   if(applied==="rejected"){
    navigationFailure={pageId:raw.pageId,documentId:raw.documentId,composerKey:raw.composerKey,
     target:raw.navigationTarget,draft:raw.draftText,turns:copyTurnEvidence(raw.turns)};
    manualInvalidated=false;
    return true;
   }
   if(applied===true)navigationFailure=null;
   return applied;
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
   const insertion=op,at=clock();
   const applied=effects.insert(prompt,raw,!!settings.replaceDraft||o.ownedDraft);
   if(applied===false){if(op===insertion){op=previous;manualInvalidated=previousInvalidation}return false}
   if(applied!==true)throw Error("Insertion outcome uncertain");
   const after=read();
   if(op!==insertion||manualInvalidated)return true;
   const unchanged=after.pageId===op.pageId&&after.documentId===op.documentId&&after.composerKey===op.composerKey&&
    after.turnsKnown===true&&sameActiveTurnEvidence(after.turns,raw.turns);
   op.owned=unchanged&&after.draftText===prompt;
   if(!op.owned&&unchanged&&raw.draftText===""&&after.draftText===""&&typeof raw.documentId==="string"&&raw.documentId&&Number.isFinite(at))
    op.pendingInsertion={at,prompt,turns:copyTurnEvidence(raw.turns)};
   return true;
  }
  if(action==="send-start"||action==="send-repeat"||action==="retry-send"){
   if(!o.sendReady||!o.exactPrompt||!o.ownedDraft||o.newTurn!==false||
      prior.operationPage!==o.pageId||prior.expectedKind!==kind||raw.draftText!==prompt)return false;
   if(action==="retry-send"&&!o.definiteSendFailure)return false;
   const previous=op;
   op={...op,submitted:true,submissionBaseline:copyTurnEvidence(raw.turns)};
   delete op.sendAttempt;
   const submitted=op,at=clock();
   const applied=effects.send(raw,prompt);
   if(applied===false){op=previous;return false}
   if(applied!==true)throw Error("Send outcome uncertain");
   // No retry evidence after an effect with an uncertain outcome.
   if(op===submitted&&!manualInvalidated)op.sendAttempt={at,prompt,turns:copyTurnEvidence(raw.turns),previousKeys:[...(raw.sendRejectionKeys||[])]};
   return true;
  }
  return false;
 }
 return {observe,execute,prepareIntent,invalidate};
}
function createDomEffects({document,window,read,inputScope=createInputScope()}){
 function targets(){return resolveComposerTargets(document)}
 function same(raw,latest){
  return latest.pageId===raw.pageId&&latest.documentId===raw.documentId&&latest.composerKey===raw.composerKey&&
    latest.pageLoaded===true&&latest.composerKnown===true&&latest.turnsKnown===true&&
    latest.online===true&&latest.supported===true&&latest.authenticated===true&&latest.usageLimited===false&&latest.attachment===false&&
    latest.manualInteraction!==true&&latest.draftText===raw.draftText&&
    latest.blankRoute===raw.blankRoute&&latest.completionMarker===raw.completionMarker&&
    latest.navigationAllowed===raw.navigationAllowed&&latest.navigationTarget===raw.navigationTarget&&
    latest.contextFull===raw.contextFull&&latest.error===raw.error&&
    JSON.stringify(latest.sendRejectionKeys||[])===JSON.stringify(raw.sendRejectionKeys||[])&&
    sameActiveTurnEvidence(latest.turns,raw.turns);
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
   const checked=targets();
   if(checked.editor!==editor||checked.button!==button)return false;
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
   try{window.location.assign(target);return true}
   catch(error){
    // Native synchronous rejection is not a successful navigation. Unknown
    // exceptions, asynchronous failures, or silence remain ambiguous.
    if(typeof window.DOMException==="function"&&error instanceof window.DOMException&&error.name==="SecurityError")
     return "rejected";
    throw error;
   }
  }
 };
}
if(typeof module!=="undefined")module.exports={createPageActions,createDomEffects,createInputScope};
