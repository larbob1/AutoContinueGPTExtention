"use strict";
(()=>{
 const marker="__autocontinueFirefoxControllerV1";
 if(globalThis[marker])return;
 globalThis[marker]=true;
 const documentId=crypto.randomUUID(),identities=new WeakMap();
 let sequence=0,suspended=false,timer=null,loopGeneration=0,controller,panel;
 const identity=e=>{if(!identities.has(e))identities.set(e,documentId+":"+(++sequence));return identities.get(e)};
 const completionTracker=createCompletionTracker();
 const read=()=>readPage(document,{pathname:location.pathname,search:location.search,online:navigator.onLine,
  pageId:documentId+":"+location.pathname,documentId,identity,completionTracker,manualInteraction:suspended});
 const inputScope=createInputScope();
 const store=createStateTransport({send:m=>browser.runtime.sendMessage(m)});
 panel=AutoContinuePanel.mountPanel({onAction:(type,payload)=>controller.action(type,payload)});
 controller=createContentController({store,makeRuntime:o=>createRuntime({...o,decide}),
  makeAdapter:()=>createPageActions({read,classify:classifyPage,effects:createDomEffects({document,window,read,inputScope})}),
  publish:s=>panel.setState(s)});
 function mount(){if(!panel.host.isConnected&&document.body)document.body.append(panel.host)}
 function manual(e){
  if(!e.isTrusted||e.composedPath().includes(panel.host)||inputScope.owns(e))return;
  // Unrelated page activity must not pause automation. Actual composer
  // interaction only revokes stale evidence; the next tick can reassess
  // immediately, respecting the configured draft replacement setting.
  if(composerInteraction(document,e))controller.invalidate();
 }
 for(const name of ["beforeinput","pointerdown","keydown","paste","drop"])document.addEventListener(name,manual,true);
 async function loop(g=loopGeneration){
  if(suspended||g!==loopGeneration)return;
  try{mount();await controller.tick()}catch{console.warn("AutoContinue: content tick failed")}
  finally{if(!suspended&&g===loopGeneration)timer=setTimeout(()=>loop(g),1000)}
 }
 window.addEventListener("pagehide",()=>{suspended=true;completionTracker(null);loopGeneration++;clearTimeout(timer);controller.invalidate()});
 window.addEventListener("pageshow",e=>{if(e.persisted&&suspended){suspended=false;void loop()}});
 browser.runtime.onMessage.addListener((m)=>{
  if(m?.channel!=="autocontinue:watch:v1")return undefined;
  if(suspended)return Promise.resolve(false);
  if(m.type==="health")return Promise.resolve(controller.health(m.epoch));
  if(m.type==="wake"){mount();return Promise.resolve(controller.wake(m.epoch))}
  return undefined;
 });
 void loop();
})();
