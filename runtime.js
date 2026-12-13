"use strict";
function createRuntime({id,store,decide,observe,execute,prepareIntent=()=>({}),clock=Date.now,onStatus=()=>{}}){
 let running=null,stopped=false,stopPending=false,stopWrite=null,stopAt=0,generation=0,epoch=null,blockedEpoch=null,first=true,status="Initializing",unapplied=null,stage="idle";
 const report=s=>{status=s;try{onStatus(s)}catch{}};
 // Only fixed stage names and known transport codes leave the runtime.
 // Never copy arbitrary exception text into the panel or diagnostic log.
 const safeCodes=new Set(["MESSAGE_TIMEOUT","MESSAGE_REJECTED","MESSAGE_NO_RESPONSE","INVALID_RECORD","INVALID_LIBRARY","STATE_COMMAND_FAILED","TAB_ID_READ","TAB_ID_WRITE","LIVE_LEASE_READ","LOCAL_STATE_READ","PRESET_READ","COMMAND_PENDING","COMMAND_EXPIRED","TAB_CLOSED","SENDER_FRAME","SENDER_ORIGIN"]);
 const failureStatus=(error)=>"Runtime or storage error; retrying from durable state ["+stage+(safeCodes.has(error?.diagnosticCode)?": "+error.diagnosticCode:"")+"]";
 const current=g=>!stopped&&generation===g;
 const only=s=>Object.fromEntries(Object.entries(s).filter(([k])=>!["enabled","startingPrompt","repeatingPrompt","replaceDraft"].includes(k)));
 const canonical=s=>JSON.stringify(Object.keys(s||{}).sort().map(k=>[k,s[k]]));
 const fields=["guardToken","pageId","navigationAllowed","pageProblem","readinessProblem","readyKey","composerKey","online","supported","authenticated","busy","ready","blank","responseComplete","draft","ownedDraft","exactPrompt","sendReady","newTurn","accepted","definiteSendFailure","sameUnsentDraft","manualInteraction","attachment","contextFull","usageLimited","serviceAvailable","recoveryFailed"];
 const guard=o=>JSON.stringify(fields.map(k=>o[k]));
 const knownActions=new Set(["insert-start","insert-repeat","send-start","send-repeat","retry-send","new-chat"]);
 const actionLabel=a=>knownActions.has(a)?a:"unknown action";
 async function persistStop(){
  if(stopWrite)return stopWrite;
  if(!stopPending)return true;
  stopWrite=(async()=>{try{await store.stop(id);stopPending=false;report("Off");return true}catch{stopAt=clock()+5000;report("Stopped locally; persistence retry scheduled");return false}})();
  try{return await stopWrite}finally{stopWrite=null}
 }
 function stop(){generation++;unapplied=null;stopped=true;blockedEpoch=epoch;stopPending=true;stopAt=0;report("Stopping");return persistStop()}
 function resumeAfterArm(newEpoch){
  if(!stopped||stopPending||stopWrite||typeof newEpoch!=="string"||!newEpoch||newEpoch===blockedEpoch)throw Error("Confirmed new lease required");
  generation++;stopped=false;epoch=newEpoch;first=true;report("Waiting for enabled state");
 }
 async function step(){
  if(stopped){if(stopPending&&clock()>=stopAt)await persistStop();return}
  const g=generation;
  stage="reading";
  const record=await store.read(id);
  if(!current(g))return;
  stage="working";
  if(!record.enabled){unapplied=null;epoch=null;first=true;report("Off");return}
  if(!record.epoch)throw Error("Missing lease");
  if(epoch!==record.epoch){unapplied=null;epoch=record.epoch;first=true}
  const saved=record.checkpoint?.state||{phase:"idle"};
  // The local runtime knows that execution was never reached. A lost
  // checkpoint acknowledgement must not strand this run in verify.
  // Reconcile only the exact revision and state written by this instance.
  if(unapplied){
   const p=unapplied;
   if(p.epoch!==record.epoch||record.revision!==p.revision||canonical(saved)!==p.expected)unapplied=null;
   else{
    await store.checkpoint(id,p.epoch,p.revision,p.rollback);
    if(current(g)){unapplied=null;report("Unapplied action recovered; rechecking readiness")}
    return;
   }
  }
  const prior={...saved,...record.settings,enabled:true};
  if(first){prior.stableKey=null;prior.stableSince=null;prior.stableAt=null;first=false}
  stage="observation";
  const before=observe(prior),at=clock();
  if(!before||typeof before.guardToken!=="string"||!before.guardToken){report("Waiting for browser evidence");return}
  stage="decision";
  const d=decide(prior,before,at),next=only(d.state),lease=epoch;
  // Persist only already-observed starter acceptance, never a speculative redirect.
  if(next.phase!=="response"){delete next.acceptedStarterConversation;delete next.acceptedStarterUser}
  if(d.action==="wait"){
   if(next.phase==="response"&&["verify","response"].includes(prior.phase)&&prior.expectedKind==="start"&&before.accepted===true&&prior.acceptedStarterConversation==null&&typeof before.conversationKey==="string"&&before.conversationKey.startsWith("/c/")&&before.conversationKey.length>3&&!before.conversationKey.slice(3).includes("/")&&typeof before.latestUserId==="string"&&before.latestUserId&&!before.latestUserId.startsWith("local-turn:")){
    next.acceptedStarterConversation=before.conversationKey;next.acceptedStarterUser=before.latestUserId;
   }
   if(prior.phase==="response"&&next.phase==="idle"&&before.responseComplete===true&&before.accepted===true&&typeof before.latestAssistantId==="string"&&before.latestAssistantId)next.completedAssistantId=before.latestAssistantId;
   if(canonical(saved)!==canonical(next)){stage="checkpoint";await store.checkpoint(id,lease,record.revision,next)}
   if(current(g))report(d.reason||"Waiting");return;
  }
  const label=actionLabel(d.action);
  // Request a short exclusive window before committing an action. A denied
  // window leaves the previous phase untouched; no send intent is fabricated.
  stage="reservation";
  const grant=typeof store.acquireAction==="function"?await store.acquireAction(id,lease,record.revision):null;
  if(!current(g))return;
  if(typeof store.acquireAction==="function"&&(!grant||clock()>=grant.expiresAt)){
   report("Waiting for browser-wide action window ["+label+"]");return;
  }
  stage="intent";
  Object.assign(next,prepareIntent(d.action,{prior,next,before,settings:record.settings,epoch:lease}));
  const rollbackState={...only(prior),stableKey:null,stableSince:null,stableAt:null};
  // Mark the intent before attempting the write. Until execute is reached
  // this instance can prove that it has not performed the DOM effect.
  unapplied={epoch:lease,revision:record.revision+1,expected:canonical(next),rollback:rollbackState};
  stage="checkpoint";
  const committed=await store.checkpoint(id,lease,record.revision,next);
  if(!current(g))return;
  // A Stop, newer checkpoint or replacement lease must win over rollback.
  const rollback=async()=>{await store.checkpoint(id,lease,committed.revision,rollbackState);if(current(g))unapplied=null};
  const rollbackUnapplied=async()=>{if(current(g))try{await rollback()}catch{}};
  let authorized;
  stage="authorization";
  try{authorized=await store.authorize(id,lease,committed.revision)}
  catch(error){await rollbackUnapplied();throw error}
  if(!current(g))return;
  if(!authorized){await rollbackUnapplied();if(current(g))report("Lease changed ["+label+"]");return}
  let latest,age;
  stage="final observation";
  try{latest=observe(prior);age=clock()-at}
  catch(error){await rollbackUnapplied();throw error}
  if(!current(g))return;
  const rejection=!latest?"missing observation":age<0||age>5000?"stale observation":
   grant&&(clock()<grant.issuedAt||clock()>=grant.expiresAt)?"expired action window":
   latest.usageLimited===true?"usage limit":latest.manualInteraction?"manual activity":
   latest.attachment?"attachment":guard(latest)!==guard(before)?"changed evidence":null;
  if(rejection){
   await rollback();if(current(g))report("Browser changed; rechecking readiness ["+label+": "+rejection+"]");return;
  }
  // Adapter must synchronously verify target and act. Only false proves no effect.
  if(!current(g))return;
  if(grant&&(clock()<grant.issuedAt||clock()>=grant.expiresAt)){await rollback();if(current(g))report("Expired action window ["+label+"]");return}
  // From this point onward execution might have occurred, even if it throws.
  // Never use the unapplied reconciliation path for such an outcome.
  const pending=unapplied;
  unapplied=null;
  stage="effect";
  const applied=execute(d.action,{before:latest,prior,next,settings:record.settings,epoch:lease});
  if(applied===false){
   // The adapter explicitly confirmed that no effect occurred. Keep the
   // reconciliation proof until rollback is acknowledged, even if its
   // storage request fails. Never restore proof after Stop or a new lease.
   if(!current(g))return;
   unapplied=pending;
   await rollback();if(current(g))report("Action not applied; rechecking ["+label+"]");return;
  }
  if(applied!==true)throw Error("Uncertain effect");
  if(current(g))report(d.reason||"Awaiting evidence");
 }
 // Detach only a stalled initial state read, before any action preparation
 // or checkpoint/authorization/DOM effect in this tick. The obsolete
 // generation cannot act when its read eventually settles. The background
 // retains its own queues; no pending write is cancelled or raced.
 function repair(){
  if(stopped||stopPending||!running||stage!=="reading")return false;
  generation++;first=true;running=null;stage="idle";
  return true;
 }
 function tick(){
  if(running)return running;
  const g=generation;
  const job=step().then(()=>generation===g).catch(error=>{if(current(g))report(failureStatus(error));return false}).finally(()=>{
   if(running===job){running=null;stage="idle"}
  });
  running=job;return job;
 }
 return {tick,stop,resumeAfterArm,repair,getStatus:()=>status};
}
if(typeof module!=="undefined")module.exports={createRuntime};
