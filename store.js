"use strict";
function createStore({storage,makeId,clock=Date.now,readDeadline=task=>task()}){
  if(!storage||typeof makeId!=="function")throw Error("Storage and ID generator required");
  const queues=new Map();
  let libraryQueue=Promise.resolve();
  // Each authoritative record has its own ordered lane. Never release a
  // lane while a mutation of that record is still unsettled.
  function serial(id,fn){
    let key;
    try{key=tabKey(id)}catch(error){return Promise.reject(error)}
    const job=(queues.get(key)||Promise.resolve()).then(fn);
    const tail=job.catch(()=>{});queues.set(key,tail);
    tail.then(()=>{if(queues.get(key)===tail)queues.delete(key)});
    return job;
  }
  // Presets use a distinct storage key and cannot authorize a run.
  const serialLibrary=fn=>{const p=libraryQueue.then(fn);libraryQueue=p.catch(()=>{});return p};
  const prefix="autocontinue:v1:";
  const defaults=()=>({startingPrompt:"",repeatingPrompt:"great let's continue",replaceDraft:false});
  const tabKey=id=>{if(typeof id!=="string"||!/^[a-zA-Z0-9-]{1,100}$/.test(id))throw Error("Invalid session identity");return prefix+"tab:"+id};
  const libraryKey=prefix+"library";
  // A read has no side effect. On timeout, abandon its result before any
  // subsequent write can begin. Never release the queue on a pending write.
  const get=async key=>(await readDeadline(()=>storage.get(key)))[key];
  const put=(key,value)=>storage.set({[key]:value});
  function settings(s){
    if(!s||typeof s.startingPrompt!=="string"||!s.startingPrompt.trim()||typeof s.repeatingPrompt!=="string"||!s.repeatingPrompt.trim()||typeof s.replaceDraft!=="boolean")throw Error("Both prompts and explicit draft policy required");
    return {startingPrompt:s.startingPrompt,repeatingPrompt:s.repeatingPrompt,replaceDraft:s.replaceDraft};
  }
  function empty(){return {version:1,revision:0,settings:defaults(),enabled:false,epoch:null,checkpoint:null}}
  async function tab(id){
    const k=tabKey(id),v=await get(k);
    if(v===undefined)return empty();
    if(v?.version!==1||!Number.isSafeInteger(v.revision)||v.revision<0||typeof v.enabled!=="boolean"||!v.settings||typeof v.settings.startingPrompt!=="string"||typeof v.settings.repeatingPrompt!=="string"||typeof v.settings.replaceDraft!=="boolean"||(v.enabled&&(typeof v.epoch!=="string"||!v.epoch)))throw Error("Invalid stored tab state; refusing automation");
    return v;
  }
  async function save(id,old,patch){
    const next={...old,...patch,revision:old.revision+1};
    await put(tabKey(id),next);return next;
  }
  const expect=(old,rev)=>{if(old.revision!==rev)throw Error("Stale state; refresh before retry")};
  const lease=(old,epoch)=>old.enabled&&typeof epoch==="string"&&old.epoch===epoch;
  const textFields=["phase","stableKey","expectedKind","operationPage","recoveryPage","intentConversation","intentUser","intentAssistant","acceptedStarterConversation","acceptedStarterUser"];
  const numberFields=["stableSince","stableAt","attempts","deadline","retryAt","cooldownUntil","recoveryAttempts"];
  function checkpoint(raw){
    if(!raw||!["idle","prepare","verify","response","recover"].includes(raw.phase))throw Error("Invalid checkpoint phase");
    const clean={};
    for(const k of textFields)if(Object.hasOwn(raw,k)){
      if(raw[k]!==null&&(typeof raw[k]!=="string"||raw[k].length>1024))throw Error("Invalid checkpoint "+k);clean[k]=raw[k];
    }
    for(const k of numberFields)if(Object.hasOwn(raw,k)){
      if(raw[k]!==null&&(!Number.isFinite(raw[k])||raw[k]<0))throw Error("Invalid checkpoint "+k);clean[k]=raw[k];
    }
    const ids=["intentConversation","intentUser","intentAssistant"];
    if(ids.some(k=>clean[k]!=null)&&(!ids.every(k=>typeof clean[k]==="string"&&clean[k].length>0)||!/^\/(?:c\/[^/]+|g\/g-[A-Za-z0-9_-]+\/c\/[A-Za-z0-9_-]+)$/.test(clean.intentConversation)))throw Error("Invalid submission evidence");
    // Document-local fallback identities cannot establish durable cross-document acceptance.
    for(const k of ["intentUser","intentAssistant","acceptedStarterUser"])if(typeof clean[k]==="string"&&clean[k].startsWith("local-turn:"))throw Error("Document-local identity is not durable submission evidence");
    const accepted=["acceptedStarterConversation","acceptedStarterUser"];
    if(accepted.some(k=>clean[k]!=null)&&(!accepted.every(k=>typeof clean[k]==="string"&&clean[k].length>0)||!clean.acceptedStarterConversation.startsWith("/c/")||clean.acceptedStarterConversation.length<=3||clean.acceptedStarterConversation.slice(3).includes("/")||clean.phase!=="response"||clean.expectedKind!=="start"))throw Error("Invalid accepted starter evidence");
    if(Object.hasOwn(raw,"serviceHold")){if(typeof raw.serviceHold!=="boolean")throw Error("Invalid service hold");clean.serviceHold=raw.serviceHold}
    if(["prepare","verify","response"].includes(clean.phase)&&(!Number.isFinite(clean.deadline)||clean.deadline<=0))throw Error("Missing operation deadline");
    if(["prepare","verify"].includes(clean.phase)&&(!["start","repeat"].includes(clean.expectedKind)||!clean.operationPage))throw Error("Missing operation identity");
    if(clean.phase==="recover"&&(!clean.recoveryPage||!Number.isFinite(clean.retryAt)))throw Error("Missing recovery checkpoint");
    return clean;
  }
  async function library(){
    const v=await get(libraryKey);
    if(v===undefined){
      // This is a library-only migration. Never read legacy tab IDs, session
      // settings, active runs, or leases. The caller holds the library lane.
      const legacy=await get("agentPresets:v1");
      if(legacy===undefined)return {revision:0,items:[]};
      if(!Number.isSafeInteger(legacy?.revision)||legacy.revision<0||!Array.isArray(legacy.items))
        throw Error("Invalid legacy saved prompt library");
      const ids=new Set(),names=new Set(),items=[];
      for(const item of legacy.items){
        const name=typeof item?.label==="string"?item.label.trim():"";
        if(typeof item?.id!=="string"||!item.id.trim()||ids.has(item.id)||!name||name.length>100||
           names.has(name.toLowerCase())||typeof item.prompt!=="string"||!item.prompt.trim())
          throw Error("Invalid or conflicting legacy saved prompt");
        ids.add(item.id);names.add(name.toLowerCase());
        items.push({id:item.id,name,prompt:item.prompt});
      }
      // Retain the source and never replace an existing target (even empty).
      // If the acknowledgement is lost, the next library read checks the
      // target again after this write settles.
      const migrated={revision:0,items};
      await put(libraryKey,migrated);
      return migrated;
    }
    if(!Number.isSafeInteger(v?.revision)||!Array.isArray(v.items)||v.items.some(x=>typeof x?.id!=="string"||typeof x?.name!=="string"||typeof x?.prompt!=="string"))throw Error("Invalid saved prompt library");
    return v;
  }
  return {
    read:id=>serial(id,()=>tab(id)),
    saveSettings:(id,revision,value)=>serial(id,async()=>{const old=await tab(id);expect(old,revision);if(old.enabled)throw Error("Stop before editing");return save(id,old,{settings:settings(value)})}),
    // Clear only this disabled tab's saved settings and stale operation
    // metadata. Keep a monotonic revision and leave the shared library intact.
    clearSettings:(id,revision)=>serial(id,async()=>{
      const old=await tab(id);expect(old,revision);
      if(old.enabled)throw Error("Stop before clearing settings");
      return save(id,old,{settings:defaults(),enabled:false,epoch:null,checkpoint:null,progress:null});
    }),
    arm:(id,revision)=>serial(id,async()=>{const old=await tab(id);expect(old,revision);if(old.enabled)throw Error("Already enabled");settings(old.settings);const epoch=makeId();if(typeof epoch!=="string"||!epoch||epoch===old.epoch)throw Error("Invalid new lease");return save(id,old,{enabled:true,epoch,checkpoint:null,progress:{epoch,startedAt:clock(),lastProgressAt:clock(),sequence:0,lastAssistantId:null}})}),
    stop:id=>serial(id,async()=>{const old=await tab(id);return save(id,old,{enabled:false,epoch:null,checkpoint:null,progress:null})}),
    checkpoint:(id,epoch,revision,value)=>serial(id,async()=>{const old=await tab(id);if(!lease(old,epoch))throw Error("Run stopped or replaced");expect(old,revision);const clean=checkpoint(value),at=clock();
      const previous=old.checkpoint?.state;
      // Keep previously verified starter identity immutable for the entire
      // response phase. Omitting the pair must not allow later substitution.
      if(previous?.phase==="response"&&previous.acceptedStarterConversation!=null&&clean.phase==="response"&&
         (clean.expectedKind!=="start"||clean.acceptedStarterConversation!==previous.acceptedStarterConversation||clean.acceptedStarterUser!==previous.acceptedStarterUser))
        throw Error("Accepted starter evidence must be preserved");
      if(clean.acceptedStarterConversation!=null){
        if(!previous||!["verify","response"].includes(previous.phase)||previous.expectedKind!=="start"||
           (previous.acceptedStarterConversation!=null&&(previous.acceptedStarterConversation!==clean.acceptedStarterConversation||previous.acceptedStarterUser!==clean.acceptedStarterUser)))throw Error("Unexpected accepted starter evidence");
      }
      let progress=old.progress;
      if(progress?.epoch!==epoch)progress={epoch,startedAt:at,lastProgressAt:at,sequence:0,lastAssistantId:null};
      const completion=value.completedAssistantId;
      if(old.checkpoint?.state?.phase==="response"&&clean.phase==="idle"&&typeof completion==="string"&&completion.length>0&&completion.length<=1024&&completion!==progress.lastAssistantId&&at>=progress.lastProgressAt)
        progress={...progress,lastProgressAt:at,sequence:progress.sequence+1,lastAssistantId:completion};
      return save(id,old,{checkpoint:{updated:at,state:clean},progress})}),
    authorize:(id,epoch,revision)=>serial(id,async()=>{const old=await tab(id);return lease(old,epoch)&&old.revision===revision}),
    listPresets:()=>serialLibrary(library),
    savePreset:(revision,value)=>serialLibrary(async()=>{
      const old=await library();expect(old,revision);
      const name=typeof value?.name==="string"?value.name.trim():"";
      if(!name||name.length>100||typeof value?.prompt!=="string"||!value.prompt.trim())throw Error("Invalid prompt name or text");
      const items=old.items.slice(),index=items.findIndex(x=>x.id===value.id);
      if(value.id!=null&&index<0)throw Error("Preset no longer exists");
      if(items.some((x,i)=>i!==index&&x.name.toLowerCase()===name.toLowerCase()))throw Error("Duplicate prompt name");
      const item={id:index<0?makeId():items[index].id,name,prompt:value.prompt};
      if(typeof item.id!=="string"||!item.id||(index<0&&items.some(x=>x.id===item.id)))throw Error("Invalid preset identity");
      if(index<0)items.push(item);else items[index]=item;
      const next={revision:old.revision+1,items};await put(libraryKey,next);return {...next,preset:item};
    }),
    deletePreset:(revision,id)=>serialLibrary(async()=>{const old=await library();expect(old,revision);if(!old.items.some(x=>x.id===id))throw Error("Preset no longer exists");const next={revision:old.revision+1,items:old.items.filter(x=>x.id!==id)};await put(libraryKey,next);return next})
  };
}
if(typeof module!=="undefined")module.exports={createStore};
