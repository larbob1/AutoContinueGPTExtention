"use strict";
function createContentController({store,makeRuntime,makeAdapter,publish,clock=Date.now}){
 let record=null,library=null,adapter=null,epoch=null,localStop=false,stopPending=false,uiBusy=false,tickPromise=null,disposed=false,status="Initializing",log=[],generation=0,heartbeatAt=null,tickStartedAt=null,renderFailed=false,libraryRequest=null;
 const id="current-tab";
 function report(s){if(s!==status){status=s;log.push(new Date(clock()).toISOString()+" "+s);if(log.length>100)log.shift()}draw()}
 function progressView(){
  const v=record?.progress,now=clock();
  if(localStop||stopPending||record?.enabled!==true||!v||v.epoch!==record.epoch||!Number.isSafeInteger(v.sequence)||v.sequence<0||!Number.isFinite(v.lastProgressAt)||!Number.isFinite(now)||now<v.lastProgressAt)return {count:null,progressOverdue:false,progressMinutes:null};
  const elapsed=now-v.lastProgressAt;
  return {count:v.sequence,progressOverdue:elapsed>=1800000,progressMinutes:Math.floor(elapsed/60000)};
 }
 function state(){return {...progressView(),ready:!!record&&!stopPending,libraryReady:!!library,enabled:stopPending||(!localStop&&record?.enabled===true),settings:record?.settings||{startingPrompt:"",repeatingPrompt:"great let's continue",replaceDraft:false},presets:library?.items||[],status,log:[...log]}}
 // The panel is a view, not an automation or Stop authority. A rendering
 // failure cannot interrupt the local stop latch or durable state writes.
 function draw(){
  if(disposed)return;
  try{publish(state());renderFailed=false}
  catch{
   if(!renderFailed){renderFailed=true;try{console.warn("AutoContinue: panel rendering failed; controller state retained")}catch{}}
  }
 }
 function bind(r){record=r;const e=r.enabled?r.epoch:null;if(e!==epoch||!adapter){epoch=e;heartbeatAt=null;adapter=makeAdapter()}draw();return r}
 const proxy={...store,
  async read(){const g=generation,r=await store.read(id);if(g!==generation||disposed)throw Error("Run changed");return bind(r)},
  async checkpoint(_id,lease,revision,value){
   const g=generation,r=await store.checkpoint(id,lease,revision,value);
   if(g!==generation||disposed||localStop)throw Error("Run changed");
   if(!r?.enabled||r.epoch!==lease||r.revision!==revision+1)throw Error("Unconfirmed checkpoint");
   // Keep health observations synchronized with acknowledged runtime state.
   if(!record||record.epoch!==lease||r.revision<record.revision)throw Error("Stale checkpoint");
   record=r;return r;
  }
 };
 const runtime=makeRuntime({id,store:proxy,observe:s=>adapter.observe(s),execute:(a,c)=>!disposed&&!localStop&&record?.enabled===true&&c.epoch===epoch?adapter.execute(a,c):false,prepareIntent:(a,c)=>adapter.prepareIntent(a,c),onStatus:report});
 function loadLibrary(){
  if(libraryRequest)return libraryRequest;
  const g=generation;
  const job=Promise.resolve().then(()=>store.listPresets()).then(l=>{
   if(g===generation&&!disposed){library=l;draw()}
  }).catch(()=>{
   if(g===generation&&!disposed&&!record?.enabled)report("Saved prompt library unavailable; chat settings remain usable");
  }).finally(()=>{if(libraryRequest===job)libraryRequest=null});
  libraryRequest=job;return job;
 }
 async function refresh({presets=false}={}){
  const g=generation,r=await store.read(id);
  if(g!==generation||disposed)return;
  bind(r);
  if(r.enabled||stopPending)return;
  // Presets are optional. Their latency or failure must not delay a run,
  // settings save, Stop, or the controller's polling loop.
  if(presets)await loadLibrary();
  else if(!library)void loadLibrary();
 }
 function tick(){
  if(disposed)return Promise.resolve();
  if(tickPromise)return tickPromise;
  if(uiBusy&&!stopPending)return Promise.resolve();
  const g=generation;
  tickStartedAt=clock();
  const job=(async()=>{
   if(stopPending){await runtime.tick();if(g!==generation||disposed)return;const r=await store.read(id);if(g===generation&&!disposed&&!r.enabled){stopPending=false;bind(r);report("Off")}return}
   if(!record){await refresh();if(g!==generation||disposed||!record)return}
   else if(!record.enabled&&!library&&!stopPending)void loadLibrary();
   if(localStop)return;
   const healthy=await runtime.tick();if(healthy!==false&&g===generation&&!disposed&&!localStop)heartbeatAt=clock();
  })().catch(error=>{if(g===generation&&!disposed)report("State unavailable; will retry"+(typeof error?.diagnosticCode==="string"&&/^[A-Z_]{1,40}$/.test(error.diagnosticCode)?" ["+error.diagnosticCode+"]":""))}).finally(()=>{if(tickPromise===job){tickPromise=null;tickStartedAt=null}});
  tickPromise=job;
  return job;
 }
 async function action(type,payload={}){
  if(disposed)return {ok:false,error:"Controller unavailable"};
  if(type==="stop"){
   const g=++generation;localStop=true;stopPending=true;draw();
   const ok=await runtime.stop();
   if(g!==generation||disposed)return {ok:false,error:"Stop confirmation superseded"};
   if(!ok){report("Stopped locally; saving stop will retry");return {ok:false,error:"Stopped locally; persistence pending"}}
   try{const r=await store.read(id);if(g!==generation||disposed||r.enabled)throw Error("Stop not confirmed");stopPending=false;bind(r);report("Off");return {ok:true,state:state(),message:"Stopped."}}
   catch{return {ok:false,error:"Stopped locally; awaiting confirmation"}}
  }
  if(uiBusy||stopPending)return {ok:false,error:"State operation in progress"};
  uiBusy=true;const g=generation;
  function stillCurrent(){if(g!==generation||disposed)throw Error("Action cancelled")}
  try{
   if(tickPromise)await tickPromise;
   stillCurrent();
   await refresh({presets:type==="save-preset"||type==="delete-preset"});
   stillCurrent();
   if(!record)throw Error("State unavailable");
   if(record.enabled)throw Error("Stop before editing or enabling");
   if((type==="save-preset"||type==="delete-preset")&&!library)throw Error("Saved prompt library unavailable");
   let preset;
   if(type==="enable"){
    if(record.enabled)throw Error("Already active");
    const r=await store.arm(id,record.revision);
    if(g!==generation||disposed){await store.stop(id);throw Error("Enable cancelled")}
    bind(r);
    if(localStop){runtime.resumeAfterArm(r.epoch);localStop=false}
    report("Enabled; checking readiness");
   }else{
    if(record.enabled)throw Error("Stop before editing");
    if(type==="save-settings"||type==="clear-settings"){
     const next=type==="save-settings"?await store.saveSettings(id,record.revision,payload):await store.clearSettings(id,record.revision);
     stillCurrent();bind(next);
    }else if(type==="save-preset"||type==="delete-preset"){
     const next=type==="save-preset"?await store.savePreset(library.revision,payload):await store.deletePreset(library.revision,payload.id);
     stillCurrent();library=next;if(type==="save-preset")preset=next.preset;
    }
    else throw Error("Unsupported action");
   }
   draw();return {ok:true,state:state(),preset,message:type==="enable"?"Enabled.":type==="clear-settings"?"Chat settings cleared. Saved prompts preserved.":"Saved."};
  }catch{if(g===generation&&!disposed)report("Action not confirmed; rechecking state");return {ok:false,error:"Action not confirmed. Check state before retrying."}}
  finally{uiBusy=false}
 }
 function invalidate(){
  if(adapter?.invalidate){
   const prior=record?{...(record.checkpoint?.state||{phase:"idle"}),...record.settings,enabled:record.enabled}:null;
   try{adapter.invalidate(prior);return}catch{}
  }
  adapter=makeAdapter();
 }
 function health(requestEpoch){
  if(disposed||localStop||stopPending||!record?.enabled||epoch!==requestEpoch||!adapter)return null;
  const prior={...(record.checkpoint?.state||{phase:"idle"}),...record.settings,enabled:true};
  const o=adapter.observe(prior);
  return {epoch,heartbeatAt,online:o.online===true,authenticated:o.authenticated===true,supported:o.supported===true,serviceReady:o.ready===true,usageLimited:o.usageLimited===true,manualInteraction:o.manualInteraction===true,attachment:o.attachment!==false,protectedDraft:o.draft===true&&!o.ownedDraft&&!record.settings.replaceDraft};
 }
 function wake(requestEpoch,request){
  if(disposed||localStop||stopPending||!record?.enabled||epoch!==requestEpoch)return false;
  if(request!==undefined&&!["repair-controller","health-check","review-recovery","review-deep-recovery"].includes(request))return false;
  if(request==="repair-controller"&&tickPromise){
   const now=clock();
   if(!uiBusy&&Number.isFinite(now)&&Number.isFinite(tickStartedAt)&&now-tickStartedAt>=120000&&runtime.repair?.()===true){
    // Fence late acknowledgements and UI updates. Do not replace the
    // adapter: already-observed submission evidence must survive repair.
    generation++;tickPromise=null;tickStartedAt=null;
    report("Controller read stalled; rechecking durable state");
   }else{
    report("Controller recovery waiting for outstanding operation; no action repeated");
    return false;
   }
  }
  void tick();return true;
 }
 function dispose(){disposed=true;generation++;adapter=null}
 return {tick,action,state,invalidate,dispose,health,wake};
}
if(typeof module!=="undefined")module.exports={createContentController};
