"use strict";
function createFirefoxBridge({api,store,makeId,scheduler=null}){
 const key="autocontinue-tab-identity-v1",prefix="autocontinue-live-lease-v1:";
 const claims=new Map(),blocked=new Set();
 let queue=Promise.resolve();
 const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p};
 const allowed=url=>typeof url==="string"&&/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)(?:\/|$)/.test(url);
 const fail=code=>{const error=Error(code);error.diagnosticCode=code;throw error};
 const checked=async(code,fn)=>{try{return await fn()}catch{fail(code)}};
 const valid=id=>typeof id==="string"&&/^[a-zA-Z0-9-]{1,100}$/.test(id);
 const live=async id=>(await api.storage.session.get(prefix+id))[prefix+id];
 const putLive=(id,value)=>api.storage.session.set({[prefix+id]:value});
 async function identity(sender){
  const tabId=sender?.tab?.id;
  if(!Number.isInteger(tabId)||tabId<0||sender.frameId!==0)fail("SENDER_FRAME");
  if(!allowed(sender.url)||!allowed(sender.tab.url))fail("SENDER_ORIGIN");
  let id=await checked("TAB_ID_READ",()=>api.sessions.getTabValue(tabId,key));
  let token=valid(id)?await checked("LIVE_LEASE_READ",()=>live(id)):null;
  if(!valid(id)||(claims.has(id)&&claims.get(id)!==tabId)||(token&&token.tabId!==tabId)){
   id=makeId();if(!valid(id))throw Error("Invalid generated identity");
   await checked("TAB_ID_WRITE",()=>api.sessions.setTabValue(tabId,key,id));
  }
  claims.set(id,tabId);return {id,tabId};
 }
 async function safeRead(id,tabId){
  const record=await checked("LOCAL_STATE_READ",()=>store.read(id));
  if(!record.enabled)return record;
  const token=await live(id);
  if(blocked.has(id)||token?.epoch!==record.epoch||token?.tabId!==tabId){
   blocked.add(id);
   await putLive(id,null);return store.stop(id);
  }
  return record;
 }
 const types=new Set(["read","saveSettings","arm","stop","checkpoint","authorize","acquireAction","listPresets","savePreset","deletePreset"]);
 function handle(message,sender){
  if(!types.has(message?.type))return undefined;
  return serial(async()=>{
   const {id,tabId}=await identity(sender);
   if(message.type==="stop"){
    blocked.add(id);
    let tokenError=false;
    try{await putLive(id,null)}catch{tokenError=true}
    const stopped=await store.stop(id);
    if(scheduler)try{await scheduler.cancel(id)}catch{}
    if(tokenError)throw Error("Run stopped; session revocation failed");
    return stopped;
   }
   if(message.type==="listPresets")return checked("PRESET_READ",()=>store.listPresets());
   if(message.type==="savePreset")return store.savePreset(message.revision,message.value);
   if(message.type==="deletePreset")return store.deletePreset(message.revision,message.id);
   const record=await safeRead(id,tabId);
   switch(message.type){
    case "read":return record;
    case "saveSettings":return store.saveSettings(id,message.revision,message.value);
    case "arm":{
     const next=await store.arm(id,message.revision);
     try{await putLive(id,{epoch:next.epoch,tabId})}
     catch{blocked.add(id);try{await store.stop(id)}catch{}throw Error("Enable not confirmed; live lease write failed")}
     blocked.delete(id);return next;
    }
    case "checkpoint":
     if(!record.enabled||blocked.has(id))throw Error("Run is not enabled");
     return store.checkpoint(id,message.epoch,message.revision,message.value);
    case "acquireAction":
     if(!scheduler||blocked.has(id)||!record.enabled||!await store.authorize(id,message.epoch,message.revision))return null;
     if(record.checkpoint?.state?.serviceHold===true)return null;
     return scheduler.acquire(id);
    case "authorize":
     return !blocked.has(id)&&record.enabled&&await store.authorize(id,message.epoch,message.revision);
   }
  });
 }
 function removed(tabId){
  return serial(async()=>{
   for(const [id,owner] of claims)if(owner===tabId){
    blocked.add(id);claims.delete(id);
    try{await putLive(id,null)}finally{await store.stop(id);if(scheduler)try{await scheduler.cancel(id)}catch{}}
   }
  });
 }
 return {handle,removed};
}
if(typeof module!=="undefined")module.exports={createFirefoxBridge};
