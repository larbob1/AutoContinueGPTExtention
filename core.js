"use strict";
const TIMING=Object.freeze({"readyMs":2000,"readinessReviewMs":60000,"composerMs":1000,"maxObservationGapMs":5000,"insertRetryMs":5000,"sendRetryMs":5000,"prepareTimeoutMs":60000,"operationTimeoutMs":1200000,"recoveryRetryMs":1200000,"recoveryBackoffMs":[15000,30000,60000,120000],"serviceCooldownMs":60000});
function decide(state, obs, now) {
  const t=TIMING, clear={stableKey:null,stableSince:null,stableAt:null};
  const wait=(reason,patch={})=>({action:"wait",reason,state:{...state,...patch}});
  const reset=(reason,patch={})=>wait(reason,{...clear,...patch});
  const act=(action,reason,patch={})=>({action,reason,state:{...state,...patch,...clear}});
  const configured=!!state.startingPrompt?.trim()&&!!state.repeatingPrompt?.trim();
  const idle={phase:"idle",attempts:0,deadline:0,retryAt:0,expectedKind:null,operationPage:null};
  function stable(key,minimum,reason,done){
    if(!key)return reset("missing stable identity");
    const continuous=state.stableKey===key&&Number.isFinite(state.stableSince)&&Number.isFinite(state.stableAt)&&now>=state.stableAt&&now-state.stableAt<=t.maxObservationGapMs;
    if(!continuous)return wait(reason,{stableKey:key,stableSince:now,stableAt:now});
    if(now-state.stableSince<minimum)return wait(reason,{stableAt:now});
    return done();
  }
  // An unresolved observation gets an actionable diagnostic after one
  // minute, not permission to navigate or submit. Reuse the checkpointed
  // stability fields with a distinct key; do not write every polling tick.
  function unresolved(reason){
    const key="unresolved:"+obs.pageId;
    const since=state.stableKey===key&&Number.isFinite(state.stableSince)&&now>=state.stableSince?state.stableSince:now;
    return wait(now-since>=t.readinessReviewMs?reason+"; review required (no action taken)":reason,
      {stableKey:key,stableSince:since,stableAt:null});
  }
  function recover(reason){
    if(!configured||!obs.pageId)return reset("configure prompts and confirm page before recovery");
    if(obs.navigationAllowed===false)return reset("Automatic new chat unavailable in this conversation mode; review manually");
    const previous=Number.isSafeInteger(state.recoveryAttempts)&&state.recoveryAttempts>=0?state.recoveryAttempts:0;
    // Initial attempt plus four confirmed retries; never retry indefinitely.
    if(previous>=t.recoveryBackoffMs.length+1)return reset("Navigation retry budget exhausted; review manually");
    const attempts=previous+1;
    const delay=t.recoveryBackoffMs[Math.min(attempts-1,t.recoveryBackoffMs.length-1)];
    return act("new-chat",reason,{phase:"recover",recoveryPage:obs.pageId,recoveryAttempts:attempts,retryAt:now+delay,deadline:now+t.recoveryRetryMs,expectedKind:null});
  }
  if(!state.enabled)return reset("disabled");
  if(obs.usageLimited===true)return reset("usage limit",{serviceHold:true});
  if(state.serviceHold){
    if(obs.serviceAvailable!==true||obs.online!==true||obs.authenticated!==true||obs.supported!==true)return reset("Usage limit hold: waiting for confirmed availability; use Stop and re-enable only after service is available");
    return reset("service available; cooldown",{serviceHold:false,cooldownUntil:now+t.serviceCooldownMs});
  }
  if(now<(state.cooldownUntil||0))return reset("service cooldown");
  if(obs.online!==true)return reset("Browser offline or network status unknown");
  if(obs.supported!==true)return reset("Unsupported ChatGPT page; open a supported conversation");
  if(obs.authenticated!==true){
    if(obs.pageProblem==="login")return reset("ChatGPT sign-in required");
    if(obs.pageProblem==="editor-missing")return reset("ChatGPT message editor not found");
    if(obs.pageProblem==="editor-ambiguous")return reset("Multiple visible message editors; waiting for one");
    if(obs.pageProblem==="composer-unrecognized")return reset("Message editor found, but composer structure is unrecognized");
    return reset("ChatGPT session or composer unavailable");
  }
  if(!obs.pageId)return reset("ChatGPT page identity unavailable");
  if(obs.manualInteraction)return reset("Browser page suspended; waiting for resume");
  if(obs.attachment)return reset("Attachment or upload protected; waiting for removal");
  if(obs.draft&&!obs.ownedDraft&&!state.replaceDraft)return reset("Unsent draft protected; clear the message box to resume");
  if(!configured)return reset("configure both prompts");
  if(state.phase==="recover"){
    if(obs.blank===true&&obs.ready===true&&obs.pageId!==state.recoveryPage&&obs.busy===false&&!obs.draft)
      return reset("new chat confirmed",idle);
    if(now<(state.retryAt||0))return reset("waiting for recovery");
    // A missing confirmation is not proof that navigation failed. Retry only
    // with positive evidence that the prior attempt ended without navigating.
    if(obs.recoveryFailed!==true||obs.pageId!==state.recoveryPage||obs.busy!==false)
      return reset(now>=state.deadline?"Navigation uncertain; supervisor review required":"Waiting for navigation confirmation");
    return stable("recovery-failed:"+obs.pageId,t.readyMs,"Confirming navigation failure",()=>recover("Confirmed new-chat failure; retry"));
  }
  if(obs.contextFull===true&&obs.busy===false)
    return stable("full:"+obs.pageId,t.readyMs,"confirming conversation limit",()=>recover("conversation full"));
  if(state.phase==="verify"){
    if(obs.accepted===true)return reset("submission confirmed",{phase:"response",deadline:now+t.operationTimeoutMs});
    if(obs.definiteSendFailure===true&&obs.sameUnsentDraft===true&&obs.ownedDraft===true&&obs.sendReady===true&&obs.busy===false&&obs.newTurn===false&&obs.pageId===state.operationPage&&obs.composerKey){
      return stable("retry:"+obs.pageId+":"+obs.composerKey,t.sendRetryMs,"confirming failed submission",()=>{
        if(state.attempts>=2)return recover("repeated definite send failure");
        return act("retry-send","confirmed failed submission",{attempts:state.attempts+1,deadline:now+t.operationTimeoutMs});
      });
    }
    const verificationMessages={
      "attempt-unobserved":"Submission verification: click evidence unavailable",
      "turns-unavailable":"Submission verification: conversation turns unavailable",
      "page-changed":"Submission verification: page changed",
      "baseline-unavailable":"Submission verification: previous turn evidence unavailable",
      "no-new-user":"Submission verification: no new user message detected",
      "baseline-changed":"Submission verification: previous turn identity changed",
      "intervening-turn":"Submission verification: unexpected user message",
      "text-mismatch":"Submission verification: new message text does not match prompt",
      "composer-not-empty":"Submission verification: matching message found, composer not empty"
    };
    const starterTransition=state.expectedKind==="start"&&state.operationPage&&obs.pageId!==state.operationPage;
    const reason=starterTransition?"Starter submission unconfirmed after page transition (no resend)":verificationMessages[obs.submissionProblem]||"Submission verification";
    // Elapsed time or an idle editor cannot prove that a click failed.
    // Keep the original phase so later positive evidence can still settle it.
    if(now>=state.deadline)return reset(reason+"; deadline exceeded, review required (no resend)");
    return reset(reason);
  }
  if(state.phase==="response"){
    if(obs.responseComplete===true&&obs.busy===false)return reset("response completed",{...idle,recoveryAttempts:0});
    if(now>=state.deadline){
      // An elapsed deadline is an incident, not evidence that an actively
      // generating or unknown-state response should be discarded.
      if(obs.busy===true)return reset("Response deadline exceeded; generation still active");
      if(obs.busy!==false)return reset("Response deadline exceeded; completion uncertain, review required");
      return reset("Response deadline exceeded; idle but completion unverified, review required");
    }
    return reset("response pending");
  }
  if(state.phase==="prepare"){
    if(obs.pageId!==state.operationPage||obs.newTurn===true)return reset("page changed; reassess",idle);
    // A healthy owned composer can wait longer than the preparation deadline
    // for a shared action window. Expiry is not evidence of a broken draft.
    if(obs.busy===false&&obs.ready===true&&obs.composerKey&&obs.ownedDraft===true&&obs.exactPrompt===true&&obs.sendReady===true){
      return stable("send:"+obs.pageId+":"+obs.composerKey,t.composerMs,"confirming exact prompt and send readiness",
        ()=>act(state.expectedKind==="start"?"send-start":"send-repeat","composer ready",{phase:"verify",attempts:1,deadline:now+t.operationTimeoutMs}));
    }
    // A changing editor or slow Send control is a local preparation problem,
    // not a reason to abandon the conversation. Reassess an empty editor;
    // retain an owned draft and keep waiting for its real Send control.
    if(now>=state.deadline&&obs.busy===false){
      if(!obs.draft)return reset("Rechecking composer",idle);
      if(obs.ownedDraft===true||state.replaceDraft!==true)return reset("Waiting for Send control",{deadline:now+t.prepareTimeoutMs});
      // Explicit replacement permits reacquiring a draft whose editor was
      // replaced; do not let an expired preparation block this recovery.
    }
    if(obs.busy!==false||obs.ready!==true||!obs.composerKey)return reset(now>=state.deadline&&obs.busy!==true?"Composer readiness deadline exceeded; review required":"waiting for composer");
    if(obs.draft&&!obs.ownedDraft&&!state.replaceDraft)return reset("unexpected draft");
    // An identical draft is not necessarily an owned draft. When explicit
    // replacement is enabled, reacquire ownership instead of timing out.
    if((obs.exactPrompt!==true||obs.ownedDraft!==true&&state.replaceDraft===true)&&now>=(state.retryAt||0))
      return act("insert-"+state.expectedKind,"retry prompt insertion",{retryAt:now+t.insertRetryMs});
    return reset("waiting for insertion or send button");
  }
  if(obs.busy!==false||obs.ready!==true||!(obs.blank===true||obs.responseComplete===true)||!obs.readyKey){
    const messages={"page-loading":"Waiting for chat page to load","generating":"Response generating; waiting for completion","turn-identity":"Conversation message identities unavailable or ambiguous","turns-missing":"Conversation messages not detected","awaiting-assistant":"Waiting for an assistant response","completion-marker":"Waiting for an idle composer or response completion","completion-settling":"Confirming stable response and idle composer","service-error":"ChatGPT reports an error; waiting for recovery"};
    const reason=messages[obs.readinessProblem]||"Waiting for confirmed chat readiness";
    // An active generation may legitimately take much longer than a minute.
    // Escalate only unresolved readiness, not a positively busy response.
    return obs.busy===true?reset(reason):unresolved(reason);
  }
  const kind=obs.blank?"start":"repeat";
  return stable("ready:"+obs.pageId+":"+obs.readyKey+":"+kind,t.readyMs,"confirming chat readiness",
    ()=>act("insert-"+kind,"chat ready",{phase:"prepare",operationPage:obs.pageId,expectedKind:kind,deadline:now+t.prepareTimeoutMs,retryAt:now+t.insertRetryMs}));
}
if(typeof module!=="undefined")module.exports={decide,TIMING};
