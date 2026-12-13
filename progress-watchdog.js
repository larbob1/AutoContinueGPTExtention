"use strict";
const LIMITS=Object.freeze({"healthMs":900000,"recoverMs":1200000,"deepMs":1500000,"failureMs":1800000,"heartbeatMs":120000,"requestMs":60000});
function progressWatch(state,obs,now){
 const t=LIMITS;
 if(!Number.isFinite(now)||now<0)throw Error("Invalid watchdog clock");
 if(obs.enabled!==true||typeof obs.epoch!=="string"||!obs.epoch)
  return {state:null,request:null,status:"off",critical:false,elapsedMs:0};
 const same=state?.epoch===obs.epoch;
 if(same&&(!Number.isFinite(state.lastProgressAt)||!Number.isFinite(state.lastClock)||now<state.lastClock))
  return {state,request:null,status:"clock or checkpoint invalid; recheck",critical:false,elapsedMs:null};
 let next=same?{...state,lastClock:now}:{epoch:obs.epoch,startedAt:now,lastProgressAt:now,lastClock:now,lastSequence:0,lastRequestAt:null,lastRequest:null,criticalRecorded:false};
 // Sequence is issued only for a newly verified completed response belonging to this lease.
 // An already present answer, a click, a new chat, or partial streaming is not progress.
 const c=obs.completion;
 const accepted=!!(same&&c?.verified===true&&c.epoch===next.epoch&&Number.isSafeInteger(c.sequence)&&c.sequence>next.lastSequence&&Number.isFinite(c.completedAt)&&c.completedAt>=next.lastProgressAt&&c.completedAt<=now);
 if(accepted){
  next.lastSequence=c.sequence;next.lastProgressAt=c.completedAt;next.lastRequestAt=null;next.lastRequest=null;next.criticalRecorded=false;
 }
 const elapsed=Math.max(0,now-next.lastProgressAt),critical=elapsed>=t.failureMs;
 const newIncident=critical&&!next.criticalRecorded;
 if(critical)next.criticalRecorded=true;
 const result=(status,request=null)=>({state:next,request,status,critical,newIncident,elapsedMs:elapsed,accepted});
 if(obs.usageLimited===true||obs.serviceHold===true)return result("blocked: service usage limit");
 if(obs.online!==true)return result("blocked: network unavailable or unknown");
 if(obs.authenticated!==true)return result("blocked: authentication unavailable or unknown");
 if(obs.supported!==true)return result("blocked: unsupported page");
 if(obs.manualInteraction||obs.attachment||obs.protectedDraft)return result("blocked: user activity or protected draft");
 if(obs.serviceReady!==true)return result("blocked: service readiness unconfirmed");
 // Requests go through the sole controller; never click, navigate, or send here.
 function request(kind,status){
  if(next.lastRequestAt!==null&&now-next.lastRequestAt<t.requestMs)return result(status+"; request cooldown");
  next.lastRequestAt=now;next.lastRequest=kind;
  return result(status,{kind,epoch:next.epoch,issuedAt:now,lastSequence:next.lastSequence});
 }
 // Allow the first controller tick a bounded startup grace. Do not
 // invent a healthy heartbeat or renew the grace on each observation.
 if(obs.heartbeatAt===null&&now-next.startedAt<t.heartbeatMs)return result("waiting for first controller heartbeat");
 if(!Number.isFinite(obs.heartbeatAt)||obs.heartbeatAt>now||now-obs.heartbeatAt>=t.heartbeatMs)
  return request("repair-controller",critical?"critical: controller unresponsive":"controller heartbeat missing");
 if(elapsed>=t.deepMs)return request("review-deep-recovery",critical?"critical: no completed response":"deep recovery review");
 if(elapsed>=t.recoverMs)return request("review-recovery","response deadline exceeded");
 if(elapsed>=t.healthMs)return request("health-check","progress health check");
 return result(accepted?"response completed":"monitoring");
}
if(typeof module!=="undefined")module.exports={progressWatch,LIMITS};
