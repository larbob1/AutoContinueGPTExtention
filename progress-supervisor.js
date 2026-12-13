"use strict";
function withDeadline(task,ms=2500,timers={set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)}){
 let timer;
 return Promise.race([Promise.resolve().then(task),new Promise((_,reject)=>{timer=timers.set(()=>reject(Error("Watchdog request timed out")),ms)})]).finally(()=>timers.clear(timer));
}
function createProgressSupervisor({api,bridge,watch,clock=Date.now,report=()=>{},deadline=withDeadline}){
 const alarm="autocontinue-progress-v1",prefix="autocontinue:watch:v1:";
 let running=null;
 const pendingWrites=new Map(),closedTabs=new Set(),cleanupNeeded=new Set(),pendingCleanup=new Map();
 function beginMonitorWrite(key,task){
  // A timeout is not cancellation. Quarantine the key until the original
  // operation settles; never issue a competing write or removal.
  if(pendingWrites.has(key))throw Error("Monitor write still pending");
  const pending=Promise.resolve(task());
  pendingWrites.set(key,pending);
  const release=()=>{if(pendingWrites.get(key)===pending)pendingWrites.delete(key)};
  pending.then(release,release);
  return pending;
 }
 function monitorWrite(key,task){const pending=beginMonitorWrite(key,task);return deadline(()=>pending)}
 function cleanupClosed(tabId){
  if(pendingCleanup.has(tabId))return pendingCleanup.get(tabId);
  if(!cleanupNeeded.has(tabId))return Promise.resolve(true);
  const key=prefix+tabId;
  const job=Promise.resolve().then(async()=>{
   // A scan may have timed out while its write remains in flight. Wait
   // for actual settlement, never race removal against that mutation.
   const previous=pendingWrites.get(key);
   if(previous)try{await previous}catch{}
   await beginMonitorWrite(key,()=>api.storage.session.remove(key));
   cleanupNeeded.delete(tabId);
   return true;
  }).catch(()=>{try{report("Closed-tab watchdog cleanup failed",tabId)}catch{}return false});
  pendingCleanup.set(tabId,job);
  const release=()=>{if(pendingCleanup.get(tabId)===job)pendingCleanup.delete(tabId)};
  job.then(release,release);
  return job;
 }
 function removed(tabId){
  if(!Number.isInteger(tabId)||tabId<0)return Promise.resolve(false);
  if(!closedTabs.has(tabId)){closedTabs.add(tabId);cleanupNeeded.add(tabId)}
  return cleanupClosed(tabId);
 }
 async function inspect(tab){
   if(!Number.isInteger(tab.id)||typeof tab.url!=="string"||closedTabs.has(tab.id))return;
   const key=prefix+tab.id;
   try{
    const quarantined=pendingWrites.has(key);
    if(quarantined)report("Watchdog monitor write still pending",tab.id);
    const record=await deadline(()=>bridge.handle({type:"read"},{tab,frameId:0,url:tab.url}));
    if(closedTabs.has(tab.id))return;
    if(record?.enabled===false){if(!quarantined)await monitorWrite(key,()=>api.storage.session.remove(key));return}
    if(record?.enabled!==true||typeof record.epoch!=="string"||!record.epoch){report("Watchdog authoritative state unavailable",tab.id);return}
    const progress=record.progress,now=clock();
    if(!progress||progress.epoch!==record.epoch||!Number.isSafeInteger(progress.sequence)||progress.sequence<0||
       !Number.isFinite(progress.startedAt)||progress.startedAt<0||!Number.isFinite(progress.lastProgressAt)||
       progress.lastProgressAt<progress.startedAt||!Number.isFinite(now)||now<progress.lastProgressAt){
      report("Watchdog durable progress invalid or clock reversed",tab.id);return;
    }
    // A quarantined secondary record cannot safely be modified or used to
    // request recovery. Authoritative progress can still establish an overdue
    // incident. Repeat the warning rather than pretend it was persisted.
    if(quarantined){
      const initial={epoch:record.epoch,startedAt:progress.startedAt,lastProgressAt:progress.lastProgressAt,lastClock:progress.lastProgressAt,lastSequence:progress.sequence,lastRequestAt:null,lastRequest:null,criticalRecorded:false};
      const result=watch(initial,{enabled:true,epoch:record.epoch,serviceReady:false},now);
      if(result.newIncident)report("Critical: 30 minutes without verified response",tab.id);
      return;
    }
    const prior=(await deadline(()=>api.storage.session.get(key)))[key];
    if(closedTabs.has(tab.id))return;
    const same=prior?.epoch===record.epoch;
    if(same&&Number.isFinite(prior.lastClock)&&now<prior.lastClock){
      report("Watchdog clock reversed; monitoring paused until consistent",tab.id);return;
    }
    // A corrupted secondary monitor is not authoritative. Rebuild only
    // from validated durable progress, without allowing an advisory wake.
    const validPrior=same&&Number.isFinite(prior.lastClock)&&Number.isFinite(prior.lastProgressAt)&&
       prior.startedAt===progress.startedAt&&prior.lastProgressAt>=progress.startedAt&&
       prior.lastClock>=prior.lastProgressAt&&prior.lastProgressAt<=progress.lastProgressAt&&
       Number.isSafeInteger(prior.lastSequence)&&prior.lastSequence>=0&&prior.lastSequence<=progress.sequence&&
       (prior.lastSequence!==progress.sequence||prior.lastProgressAt===progress.lastProgressAt)&&
       (prior.lastSequence===progress.sequence||prior.lastProgressAt<=progress.lastProgressAt)&&
       (prior.lastRequestAt===null||Number.isFinite(prior.lastRequestAt)&&prior.lastRequestAt>=0&&prior.lastRequestAt<=prior.lastClock)&&
       typeof prior.criticalRecorded==="boolean";
    const rebuilding=same&&!validPrior;
    if(rebuilding)report("Watchdog monitor inconsistent; rebuilding from durable progress",tab.id);
    // Monitoring is independent of the content loop. The controller provides
    // a fresh, restricted health observation only when it can respond.
    let health=null;
    try{health=await deadline(()=>api.tabs.sendMessage(tab.id,{channel:"autocontinue:watch:v1",type:"health",epoch:record.epoch},{frameId:0}))}catch{}
    if(closedTabs.has(tab.id))return;
    const valid=health?.epoch===record.epoch;
    if(!valid)report("Controller health unavailable",tab.id);
    const obs={enabled:true,epoch:record.epoch,heartbeatAt:valid?health.heartbeatAt:null,
      online:valid&&health.online===true,authenticated:valid&&health.authenticated===true,supported:valid&&health.supported===true,
      serviceReady:valid&&health.serviceReady===true,usageLimited:valid&&health.usageLimited===true,
      serviceHold:record.checkpoint?.state?.serviceHold===true,manualInteraction:valid&&health.manualInteraction===true,
      attachment:valid&&health.attachment===true,protectedDraft:valid&&health.protectedDraft===true};
    // Start from durable progress, not from the first alarm after a restart.
    const initial=validPrior?prior:{epoch:record.epoch,startedAt:progress.startedAt,lastProgressAt:progress.lastProgressAt,lastClock:Math.min(now,progress.lastProgressAt),lastSequence:progress.sequence,lastRequestAt:null,lastRequest:null,criticalRecorded:false};
    if(progress.sequence>initial.lastSequence)obs.completion={verified:true,epoch:record.epoch,sequence:progress.sequence,completedAt:progress.lastProgressAt};
    if(rebuilding)obs.serviceReady=false;
    // Health is sampled asynchronously; compare its heartbeat against the
    // evaluation time, not the earlier state-read time.
    const evaluatedAt=clock();
    if(!Number.isFinite(evaluatedAt)||evaluatedAt<now){
      report("Watchdog clock reversed during health check",tab.id);return;
    }
    const result=watch(initial,obs,evaluatedAt);
    // Emit a critical incident even if its deduplication record cannot be saved.
    // A failed write may cause a repeated warning, which is safer than silence.
    if(result.newIncident)report("Critical: 30 minutes without verified response",tab.id);
    await monitorWrite(key,()=>api.storage.session.set({[key]:result.state}));
    // Advisory wake only. Never navigate, send, or override a stop from here.
    if(result.request&&valid&&!closedTabs.has(tab.id)){
     try{const ack=await deadline(()=>api.tabs.sendMessage(tab.id,{channel:"autocontinue:watch:v1",type:"wake",epoch:record.epoch,request:result.request.kind},{frameId:0}));if(ack!==true)throw Error("Wake declined")}catch{report("Controller wake not confirmed",tab.id)}
    }
   }catch{report("Watchdog scan failed for tab",tab.id)}
 }
 async function scan(){
  for(const tabId of cleanupNeeded)void cleanupClosed(tabId);
  const tabs=await deadline(()=>api.tabs.query({url:["https://chatgpt.com/*","https://chat.openai.com/*"]}));
  // Bounded batches keep a slow receiver from blocking all other tabs.
  for(let i=0;i<tabs.length;i+=8)await Promise.allSettled(tabs.slice(i,i+8).map(inspect));
 }
 function tick(){if(running)return running;running=scan().catch(()=>report("Watchdog scan unavailable")).finally(()=>{running=null});return running}
 function onAlarm(a){if(a.name===alarm)void tick()}
 api.alarms.onAlarm.addListener(onAlarm);
 api.tabs.onRemoved?.addListener(tabId=>{void removed(tabId)});
 // Creating an alarm with an existing name replaces it and resets its
 // scheduled firing. A background restart must preserve a valid alarm.
 let alarmAttempt=null,alarmCreation=null,lastAlarmAttempt=null,alarmConfirmed=false;
 async function ensureAlarm(){
  try{
   const existing=typeof api.alarms.get==="function"?await deadline(()=>api.alarms.get(alarm)):null;
   if(existing?.name===alarm&&existing.periodInMinutes===1&&Number.isFinite(existing.scheduledTime))return true;
   // A deadline cannot cancel a browser mutation. Retain the pending
   // registration until it settles; never race it with a replacement.
   const pending=Promise.resolve(api.alarms.create(alarm,{periodInMinutes:1}));
   alarmCreation=pending;
   const release=()=>{if(alarmCreation===pending)alarmCreation=null};
   pending.then(release,release);
   await deadline(()=>pending);
   return true;
  }catch{try{report("Watchdog alarm initialization failed")}catch{}return false}
 }
 function retryAlarm(){
  if(alarmAttempt)return alarmAttempt;
  if(alarmCreation)return Promise.resolve(false);
  const now=clock();
  if(!Number.isFinite(now)||now<0)return Promise.resolve(false);
  // A previously confirmed alarm may disappear while the background lives.
  // Revalidate on ordinary activity every five minutes, without resetting
  // a valid alarm. Failed checks retain the shorter retry interval.
  const interval=alarmConfirmed?300000:60000;
  if(lastAlarmAttempt!==null&&now>=lastAlarmAttempt&&now-lastAlarmAttempt<interval)return Promise.resolve(alarmConfirmed);
  // A wall-clock rollback should not suppress maintenance indefinitely.

  lastAlarmAttempt=now;
  const attempt=ensureAlarm().then(ok=>{alarmConfirmed=ok;return ok});
  alarmAttempt=attempt;
  const release=()=>{if(alarmAttempt===attempt)alarmAttempt=null};
  attempt.then(release,release);
  return attempt;
 }
 const alarmReady=retryAlarm();
 return {tick,alarmReady,retryAlarm,removed};
}
if(typeof module!=="undefined")module.exports={createProgressSupervisor,withDeadline};
