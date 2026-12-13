"use strict";
function createRuntime({id,store,decide,observe,execute,prepareIntent=()=>({}),clock=Date.now,onStatus=()=>{}}){
 let running=null,stopped=false,stopPending=false,stopWrite=null,stopAt=0,generation=0,epoch=null,blockedEpoch=null,first=true,status="Initializing";
 const report=s=>{status=s;try{onStatus(s)}catch{}};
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
 function stop(){generation++;stopped=true;blockedEpoch=epoch;stopPending=true;stopAt=0;report("Stopping");return persistStop()}
 function resumeAfterArm(newEpoch){
  if(!stopped||stopPending||stopWrite||typeof newEpoch!=="string"||!newEpoch||newEpoch===blockedEpoch)throw Error("Confirmed new lease required");
  generation++;stopped=false;epoch=newEpoch;first=true;report("Waiting for enabled state");
 }
 async function step(){
  if(stopped){if(stopPending&&clock()>=stopAt)await persistStop();return}
  const g=generation,record=await store.read(id);
  if(!current(g))return;
  if(!record.enabled){epoch=null;first=true;report("Off");return}
  if(!record.epoch)throw Error("Missing lease");
  if(epoch!==record.epoch){epoch=record.epoch;first=true}
  const saved=record.checkpoint?.state||{phase:"idle"};
  const prior={...saved,...record.settings,enabled:true};
  if(first){prior.stableKey=null;prior.stableSince=null;prior.stableAt=null;first=false}
  const before=observe(prior),at=clock();
  if(!before||typeof before.guardToken!=="string"||!before.guardToken){report("Waiting for browser evidence");return}
  const d=decide(prior,before,at),next=only(d.state),lease=epoch;
  // Persist only already-observed starter acceptance, never a speculative redirect.
  if(next.phase!=="response"){delete next.acceptedStarterConversation;delete next.acceptedStarterUser}
  if(d.action==="wait"){
   if(next.phase==="response"&&["verify","response"].includes(prior.phase)&&prior.expectedKind==="start"&&before.accepted===true&&prior.acceptedStarterConversation==null&&typeof before.conversationKey==="string"&&before.conversationKey.startsWith("/c/")&&before.conversationKey.length>3&&!before.conversationKey.slice(3).includes("/")&&typeof before.latestUserId==="string"&&before.latestUserId&&!before.latestUserId.startsWith("local-turn:")){
    next.acceptedStarterConversation=before.conversationKey;next.acceptedStarterUser=before.latestUserId;
   }
   if(prior.phase==="response"&&next.phase==="idle"&&before.responseComplete===true&&before.accepted===true&&typeof before.latestAssistantId==="string"&&before.latestAssistantId)next.completedAssistantId=before.latestAssistantId;
   if(canonical(saved)!==canonical(next))await store.checkpoint(id,lease,record.revision,next);
   if(current(g))report(d.reason||"Waiting");return;
  }
  const label=actionLabel(d.action);
  // Request a short exclusive window before committing an action. A denied
  // window leaves the previous phase untouched; no send intent is fabricated.
  const grant=typeof store.acquireAction==="function"?await store.acquireAction(id,lease,record.revision):null;
  if(!current(g))return;
  if(typeof store.acquireAction==="function"&&(!grant||clock()>=grant.expiresAt)){
   report("Waiting for browser-wide action window ["+label+"]");return;
  }
  Object.assign(next,prepareIntent(d.action,{prior,next,before,settings:record.settings,epoch:lease}));
  const committed=await store.checkpoint(id,lease,record.revision,next);
  if(!current(g))return;
  // No DOM effect has occurred yet. If authorization or observation fails,
  // try to restore the prior phase using the exact committed lease/revision.
  // A Stop, newer checkpoint or replacement lease must win over rollback.
  const rollback=()=>store.checkpoint(id,lease,committed.revision,{...only(prior),stableKey:null,stableSince:null,stableAt:null});
  const rollbackUnapplied=async()=>{if(current(g))try{await rollback()}catch{}};
  let authorized;
  try{authorized=await store.authorize(id,lease,committed.revision)}
  catch(error){await rollbackUnapplied();throw error}
  if(!current(g))return;
  if(!authorized){await rollbackUnapplied();if(current(g))report("Lease changed ["+label+"]");return}
  let latest,age;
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
  const applied=execute(d.action,{before:latest,prior,next,settings:record.settings,epoch:lease});
  if(applied===false){await rollback();if(current(g))report("Action not applied; rechecking ["+label+"]");return}
  if(applied!==true)throw Error("Uncertain effect");
  if(current(g))report(d.reason||"Awaiting evidence");
 }
 function tick(){
  if(running)return running;
  running=step().then(()=>true).catch(()=>{if(!stopped)report("Runtime or storage error; retrying from durable state");return false}).finally(()=>{running=null});
  return running;
 }
 return {tick,stop,resumeAfterArm,getStatus:()=>status};
}
if(typeof module!=="undefined")module.exports={createRuntime};
