"use strict";
(()=>{
 const marker="__autocontinueFirefoxControllerV1";
 if(globalThis[marker])return;
 // Reserve a single bootstrap, including when panel construction fails.
 // The timer remains independent of the asynchronous controller tick.
 globalThis[marker]=true;
 const documentId=crypto.randomUUID(),identities=new WeakMap();
 let sequence=0,suspended=false,timer=null,controller=null,panel=null,lastTick=null,startupWarned=false;
 const identity=e=>{if(!identities.has(e))identities.set(e,documentId+":"+(++sequence));return identities.get(e)};
 const completionTracker=createCompletionTracker();
 const read=()=>readPage(document,{pathname:location.pathname,search:location.search,online:navigator.onLine,
  pageId:documentId+":"+location.pathname,documentId,identity,completionTracker,manualInteraction:suspended});
 const inputScope=createInputScope();
 function bootstrap(){
  if(controller&&panel)return true;
  if(!document.body)return false;
  let candidate=null;
  try{
   const store=createStateTransport({send:m=>browser.runtime.sendMessage(m)});
   let preference=null;
   candidate=AutoContinuePanel.mountPanel({onAction:(type,payload)=>controller?controller.action(type,payload):Promise.resolve({ok:false,error:"Controller initializing"}),
    onCollapse:value=>preference?.save(value)});
   if(browser.storage?.local&&typeof AutoContinuePanel.createCollapsePreference==="function"){
    preference=AutoContinuePanel.createCollapsePreference({storage:browser.storage.local,onChange:value=>candidate.setCollapsed(value),
     report:message=>console.warn("AutoContinue:",message)});
   }
   const next=createContentController({store,makeRuntime:o=>createRuntime({...o,decide}),
    makeAdapter:()=>createPageActions({read,classify:classifyPage,effects:createDomEffects({document,window,read,inputScope})}),
    publish:s=>candidate.setState(s)});
   document.body.append(candidate.host);
   panel=candidate;controller=next;startupWarned=false;
   void preference?.load();
   return true;
  }catch{
   try{candidate?.destroy()}catch{}
   if(!startupWarned){console.warn("AutoContinue: startup failed; retry scheduled");startupWarned=true}
   return false;
  }
 }
 function mount(){if(panel&&!panel.host.isConnected&&document.body)document.body.append(panel.host)}
 function manual(e){
  if(!controller||!panel||!e.isTrusted||e.composedPath().includes(panel.host)||inputScope.owns(e))return;
  if(composerInteraction(document,e))controller.invalidate();
 }
 function schedule(){
  if(!suspended&&timer===null)timer=setTimeout(()=>{timer=null;loop()},1000);
 }
 function loop(){
  if(suspended)return;
  try{
   if(!bootstrap())return;
   mount();
   const job=controller.tick();
   // Coalesced ticks are observed once. A hung promise must not stop
   // panel maintenance or prevent an advisory watchdog message.
   if(job!==lastTick){
    lastTick=job;
    Promise.resolve(job).catch(()=>console.warn("AutoContinue: content tick failed")).finally(()=>{if(lastTick===job)lastTick=null});
   }
  }catch{console.warn("AutoContinue: content maintenance failed")}
  finally{schedule()}
 }
 for(const name of ["beforeinput","pointerdown","keydown","paste","drop"])document.addEventListener(name,manual,true);
 window.addEventListener("pagehide",()=>{
  suspended=true;completionTracker(null);
  if(timer!==null){clearTimeout(timer);timer=null}
  controller?.invalidate();
 });
 window.addEventListener("pageshow",e=>{if(e.persisted&&suspended){suspended=false;loop()}});
 browser.runtime.onMessage.addListener(m=>{
  if(m?.channel==="autocontinue:toolbar:v1"&&m.type==="stop"){
   if(suspended||!controller)return Promise.resolve(false);
   // Stop latches locally before any asynchronous persistence. A missing
   // panel must not prevent it; remounting is only best effort.
   const result=controller.action("stop");
   try{mount();schedule()}catch{}
   return Promise.resolve(result).then(r=>r?.ok===true,()=>false);
  }
  if(m?.channel!=="autocontinue:watch:v1")return undefined;
  if(suspended||!controller)return Promise.resolve(m.type==="health"?null:false);
  if(m.type==="health")return Promise.resolve(controller.health(m.epoch));
  if(m.type==="wake"){
   mount();schedule();
   return Promise.resolve(controller.wake(m.epoch,m.request));
  }
  return undefined;
 });
 loop();
})();
