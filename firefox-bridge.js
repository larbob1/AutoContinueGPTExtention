"use strict";
function createFirefoxBridge({api,store,makeId,scheduler=null,clock=Date.now,maxQueueAgeMs=6000,readDeadline=task=>task()}){
 const key="autocontinue-tab-identity-v1",prefix="autocontinue-live-lease-v1:";
 const claims=new Map(),blocked=new Set(),stopVersions=new Map(),pendingStops=new Map(),pendingCommands=new Map();
 const closedTabs=new Set(),pendingRemovals=new Map(),pendingCancels=new Map(),pendingIdentities=new Map();
 let libraryQueue=Promise.resolve();
 const tabQueues=new Map();
 function serial(tab,fn){
  const job=(tabQueues.get(tab)||Promise.resolve()).then(fn),tail=job.catch(()=>{});
  tabQueues.set(tab,tail);
  tail.then(()=>{if(tabQueues.get(tab)===tail)tabQueues.delete(tab)});
  return job;
 }
 const serialLibrary=fn=>{const p=libraryQueue.then(fn);libraryQueue=p.catch(()=>{});return p};
 const allowed=url=>typeof url==="string"&&/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)(?:\/|$)/.test(url);
 const fail=code=>{const error=Error(code);error.diagnosticCode=code;throw error};
 const checked=async(code,fn)=>{try{return await fn()}catch{fail(code)}};
 const valid=id=>typeof id==="string"&&/^[a-zA-Z0-9-]{1,100}$/.test(id);
 const live=async id=>(await readDeadline(()=>api.storage.session.get(prefix+id)))[prefix+id];
 const putLive=(id,value)=>api.storage.session.set({[prefix+id]:value});
 function cancelWaiting(id){
  // Revocation, not removal of a waiter, is authoritative Stop. Queue the
  // optional cleanup before acknowledging Stop, but do not await it.
  if(!scheduler||pendingCancels.has(id))return;
  try{
   const job=Promise.resolve(scheduler.cancel(id));pendingCancels.set(id,job);
   const release=()=>{if(pendingCancels.get(id)===job)pendingCancels.delete(id)};
   job.then(release,release);
  }catch{}
 }
 function senderTab(sender){
  const tabId=sender?.tab?.id;
  if(!Number.isInteger(tabId)||tabId<0||sender.frameId!==0)fail("SENDER_FRAME");
  if(!allowed(sender.url)||!allowed(sender.tab.url))fail("SENDER_ORIGIN");
  return tabId;
 }
 async function identity(sender,admit){
  const tabId=senderTab(sender);
  let id=await checked("TAB_ID_READ",()=>readDeadline(()=>api.sessions.getTabValue(tabId,key)));
  let token=valid(id)?await checked("LIVE_LEASE_READ",()=>live(id)):null;
  admit();
  // Claim ownership atomically in this background instance, before the
  // asynchronous identity write. No await separates the check and claim.
  // The tab lane retains uncertain mutations; unrelated tabs need not wait.
  if(!valid(id)||(claims.has(id)&&claims.get(id)!==tabId)||(token&&token.tabId!==tabId)){
   const reserved=pendingIdentities.get(tabId);
   if(reserved!==undefined){
    if(claims.get(reserved)!==tabId)throw Error("Identity reservation lost");
    id=reserved;
   }else{
    id=makeId();if(!valid(id)||claims.has(id))throw Error("Invalid or conflicting generated identity");
    claims.set(id,tabId);pendingIdentities.set(tabId,id);
   }
   // A rejected write may have taken effect. Retry only the original
   // reservation for this tab rather than accumulating fresh claims.
   await checked("TAB_ID_WRITE",()=>api.sessions.setTabValue(tabId,key,id));
  }else claims.set(id,tabId);
  pendingIdentities.delete(tabId);
  return {id,tabId};
 }
 async function safeRead(id,tabId){
  const record=await checked("LOCAL_STATE_READ",()=>store.read(id));
  if(!record.enabled)return record;
  if(pendingStops.has(tabId))fail("COMMAND_PENDING");
  const token=await checked("LIVE_LEASE_READ",()=>live(id));
  if(pendingStops.has(tabId))fail("COMMAND_PENDING");
  if(blocked.has(id)||token?.epoch!==record.epoch||token?.tabId!==tabId){
   blocked.add(id);
   await putLive(id,null);return store.stop(id);
  }
  return record;
 }
 const types=new Set(["read","saveSettings","clearSettings","arm","stop","checkpoint","authorize","acquireAction","listPresets","savePreset","deletePreset"]);
 function handle(message,sender){
  if(!types.has(message?.type))return undefined;
  let tab;
  try{tab=senderTab(sender)}catch(error){return Promise.reject(error)}
  if(closedTabs.has(tab))return Promise.reject(Object.assign(Error("Tab closed"),{diagnosticCode:"TAB_CLOSED"}));
  const commandKey=tab+":"+message.type,existing=pendingCommands.get(commandKey);
  if(existing){
   if(message.type==="stop")return existing;
   return Promise.reject(Object.assign(Error("State command pending"),{diagnosticCode:"COMMAND_PENDING"}));
  }
  const admittedAt=clock();
  function fresh(){
   const age=clock()-admittedAt;
   if(message.type!=="stop"&&(!Number.isFinite(age)||age<0||age>=maxQueueAgeMs))fail("COMMAND_EXPIRED");
  }
  const version=()=>stopVersions.get(tab)||0;
  let ticket=version();
  const guarded=["arm","checkpoint","authorize","acquireAction","clearSettings"].includes(message.type);
  const libraryCommand=["listPresets","savePreset","deletePreset"].includes(message.type);
  const current=()=>ticket===version()&&!pendingStops.has(tab)&&!closedTabs.has(tab);
  if(message.type==="stop"){
   ticket=version()+1;stopVersions.set(tab,ticket);pendingStops.set(tab,ticket);
   // Local admission gate is immediate, even when the durable queue is stalled.
   for(const [id,owner] of claims)if(owner===tab)blocked.add(id);
  }else if(guarded&&!current())return Promise.reject(Error("Stop pending"));
  const admitted=serial(tab,async()=>{
   fresh();
   if(closedTabs.has(tab)&&message.type!=="stop")fail("TAB_CLOSED");
   if(guarded&&!current())throw Error("Stop superseded action");
   const {id,tabId}=await identity(sender,()=>{
    fresh();
    if(closedTabs.has(tab)&&message.type!=="stop")fail("TAB_CLOSED");
    if(guarded&&!current())throw Error("Stop superseded action");
   });
   fresh();
   if(closedTabs.has(tab)&&message.type!=="stop")fail("TAB_CLOSED");
   if(guarded&&!current())throw Error("Stop superseded action");
   if(message.type==="stop"){
    blocked.add(id);
    // These two revocations affect different authoritative records. Start
    // both so a stalled session write cannot prevent durable disabling.
    // Keep this tab lane occupied until both settle; never race a re-arm.
    const [tokenResult,stopResult]=await Promise.allSettled([
     Promise.resolve().then(()=>putLive(id,null)),
     Promise.resolve().then(()=>store.stop(id))
    ]);
    if(stopResult.status==="rejected")throw Error("Durable stop not confirmed");
    const stopped=stopResult.value;
    cancelWaiting(id);
    if(tokenResult.status==="rejected")throw Error("Run stopped; session revocation failed");
    if(pendingStops.get(tab)===ticket)pendingStops.delete(tab);
    return stopped;
   }
   // Keep each tab's sender and identity admission ordered, but do not
   // hold its run queue while awaiting unrelated preset storage.
   if(libraryCommand)return null;
   const record=await safeRead(id,tabId);
   fresh();
   if(closedTabs.has(tab)&&message.type!=="stop")fail("TAB_CLOSED");
   if(guarded&&!current())throw Error("Stop superseded action");
   switch(message.type){
    case "read":return record;
    case "saveSettings":return store.saveSettings(id,message.revision,message.value);
    case "clearSettings":return store.clearSettings(id,message.revision);
    case "arm":{
     const next=await store.arm(id,message.revision);
     if(!current()){blocked.add(id);throw Error("Stop superseded enable")}
     try{await putLive(id,{epoch:next.epoch,tabId})}
     catch{blocked.add(id);try{await store.stop(id)}catch{}throw Error("Enable not confirmed; live lease write failed")}
     if(!current()){blocked.add(id);throw Error("Stop superseded enable")}
     blocked.delete(id);return next;
    }
    case "checkpoint":
     if(!record.enabled||blocked.has(id))throw Error("Run is not enabled");
     {const saved=await store.checkpoint(id,message.epoch,message.revision,message.value);if(!current())throw Error("Stop superseded checkpoint");return saved}
    case "acquireAction":
     if(!scheduler||blocked.has(id)||!record.enabled||!await store.authorize(id,message.epoch,message.revision))return null;
     if(record.checkpoint?.state?.serviceHold===true)return null;
     if(!current())return null;
     fresh();
     // The shared scheduler owns its mutation until settlement. Do not
     // hold this tab lane while waiting for that independent reservation.
     const eligible=()=>{
      const age=clock()-admittedAt;
      return current()&&!blocked.has(id)&&claims.get(id)===tab&&Number.isFinite(age)&&age>=0&&age<maxQueueAgeMs;
     };
     return {id,pending:Promise.resolve(scheduler.acquire(id,eligible))};
    case "authorize":
     {const allowed=!blocked.has(id)&&record.enabled&&await store.authorize(id,message.epoch,message.revision);fresh();return allowed&&current()}
   }
  });
  const job=libraryCommand?admitted.then(()=>serialLibrary(async()=>{
   fresh();
   if(closedTabs.has(tab))fail("TAB_CLOSED");
   if(message.type==="listPresets")return checked("PRESET_READ",()=>store.listPresets());
   if(message.type==="savePreset")return store.savePreset(message.revision,message.value);
   return store.deletePreset(message.revision,message.id);
  })):message.type==="acquireAction"?admitted.then(async request=>{
   if(!request)return null;
   const grant=await request.pending;
   if(!current())return null;
   fresh();
   if(!grant)return null;
   // Re-enter the authoritative lane only for validation, never to wait
   // on the scheduler. Stop, closure or another checkpoint may have won.
   return serial(tab,async()=>{
    if(!current()||blocked.has(request.id)||claims.get(request.id)!==tab)return null;
    fresh();
    const record=await safeRead(request.id,tab);
    if(!current()||!record.enabled||record.epoch!==message.epoch||record.revision!==message.revision||record.checkpoint?.state?.serviceHold===true)return null;
    fresh();
    const now=clock();
    return Number.isFinite(now)&&now>=grant.issuedAt&&now<grant.expiresAt?grant:null;
   });
  }):admitted;
  pendingCommands.set(commandKey,job);
  const release=()=>{if(pendingCommands.get(commandKey)===job)pendingCommands.delete(commandKey)};
  job.then(release,release);
  return job;
 }
 function removed(tabId){
  if(!Number.isInteger(tabId)||tabId<0)return Promise.resolve();
  if(pendingRemovals.has(tabId))return pendingRemovals.get(tabId);
  // Close admission synchronously, before waiting for durable cleanup.
  // Firefox tab IDs are unique within a browser session.
  closedTabs.add(tabId);
  stopVersions.set(tabId,(stopVersions.get(tabId)||0)+1);
  for(const [id,owner] of claims)if(owner===tabId)blocked.add(id);
  const job=serial(tabId,async()=>{
   for(const [id,owner] of [...claims])if(owner===tabId){
    blocked.add(id);
    // Retain the claim on uncertain cleanup so a subsequent notification
    // can retry revocation without racing a new owner.
    try{await putLive(id,null)}finally{await store.stop(id);cancelWaiting(id)}
    claims.delete(id);
   }
   pendingIdentities.delete(tabId);pendingStops.delete(tabId);stopVersions.delete(tabId);
  });
  pendingRemovals.set(tabId,job);
  const release=()=>{if(pendingRemovals.get(tabId)===job)pendingRemovals.delete(tabId)};
  job.then(release,release);return job;
 }
 return {handle,removed};
}
// Browser-owned action events provide the tab identity. This is not a
// content-message command, and no page or untrusted caller can arm a run.
function installToolbarStop({api,bridge,deadline=task=>task(),report=()=>{}}){
 if(!api.action?.onClicked)return;
 const supported=t=>Number.isInteger(t?.id)&&typeof t.url==="string"&&/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)(?:\/|$)/.test(t.url);
 async function stop(tab){
  if(!supported(tab))return false;
  let current=await deadline(()=>api.tabs.get(tab.id));
  if(!supported(current)||current.id!==tab.id)return false;
  try{
   if(await deadline(()=>api.tabs.sendMessage(tab.id,{channel:"autocontinue:toolbar:v1",type:"stop"},{frameId:0}))===true)return true;
  }catch{}
  // If the receiver is absent or its acknowledgement is lost, request the
  // same authoritative Stop. The bridge joins any still-pending Stop.
  current=await deadline(()=>api.tabs.get(tab.id));
  if(!supported(current)||current.id!==tab.id)return false;
  const stopped=await bridge.handle({type:"stop"},{tab:current,frameId:0,url:current.url});
  return stopped?.enabled===false;
 }
 api.action.onClicked.addListener(tab=>{void stop(tab).then(ok=>{
  if(!ok)report("Toolbar Stop not confirmed",tab?.id);
 }).catch(()=>{report("Toolbar Stop not confirmed",tab?.id)})});
 return stop;
}
if(typeof module!=="undefined")module.exports={createFirefoxBridge,installToolbarStop};
