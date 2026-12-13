"use strict";
const SAFE_STATE_CODES=new Set(["SENDER_FRAME","SENDER_ORIGIN","TAB_ID_READ","TAB_ID_WRITE","LIVE_LEASE_READ","LOCAL_STATE_READ","PRESET_READ","COMMAND_PENDING","COMMAND_EXPIRED","TAB_CLOSED"]);
function installBackgroundTransport({api,bridge,report=()=>{},onActivity=()=>{}}){
 const channel="autocontinue:state:v1";
 const commands=new Set(["read","saveSettings","clearSettings","arm","stop","checkpoint","authorize","acquireAction","listPresets","savePreset","deletePreset"]);
 function listener(message,sender){
  if(message?.channel!==channel)return undefined;
  if(!commands.has(message.type))return Promise.resolve({ok:false,error:"Unsupported state command"});
  return Promise.resolve().then(()=>bridge.handle(message,sender)).then(value=>{
   if(value===undefined)throw Error("Missing state result");
   // Only a confirmed bridge command triggers advisory maintenance.
   // Do not delay the command response or allow maintenance to change it.
   try{Promise.resolve(onActivity()).catch(()=>{})}catch{}
   return {ok:true,value};
  }).catch(error=>{
   const code=SAFE_STATE_CODES.has(error?.diagnosticCode)?error.diagnosticCode:"STATE_COMMAND_FAILED";
   try{report("State command failed: "+message.type+" ["+code+"]")}catch{}
   // Do not expose browser exceptions, prompt contents or storage values.
   return {ok:false,error:"State command failed: "+message.type,code};
  });
 }
 function removed(tabId){
  try{Promise.resolve(bridge.removed(tabId)).catch(()=>{try{report("Tab session cleanup failed")}catch{}})}
  catch{try{report("Tab session cleanup failed")}catch{}}
 }
 api.runtime.onMessage.addListener(listener);
 api.tabs.onRemoved.addListener(removed);
 return ()=>{api.runtime.onMessage.removeListener(listener);api.tabs.onRemoved.removeListener(removed)};
}
function createStateTransport({send,timeoutMs=8000,timers={set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)}}){
 if(typeof send!=="function")throw Error("Missing state transport");
 const channel="autocontinue:state:v1";
 async function request(type,fields={}){
  const tagged=(code)=>Object.assign(Error("State transport: "+code),{diagnosticCode:code});
  let timer;
  // A timeout is not cancellation or proof that a background write failed.
  const result=await Promise.race([
   Promise.resolve().then(()=>send({...fields,channel,type})).catch(()=>{throw tagged("MESSAGE_REJECTED")}),
   new Promise((_,reject)=>{timer=timers.set(()=>reject(tagged("MESSAGE_TIMEOUT")),timeoutMs)})
  ]).finally(()=>timers.clear(timer));
  if(result===undefined||result===null)throw tagged("MESSAGE_NO_RESPONSE");
  if(result?.ok!==true||!Object.hasOwn(result,"value")){
   const error=Error("State request not confirmed: "+type);
   error.diagnosticCode=SAFE_STATE_CODES.has(result?.code)?result.code:"STATE_COMMAND_FAILED";throw error;
  }
  return result.value;
 }
 function record(value){
  if(!value||typeof value.enabled!=="boolean"||!Number.isSafeInteger(value.revision)||value.revision<0||
     !value.settings||typeof value.settings.startingPrompt!=="string"||typeof value.settings.repeatingPrompt!=="string"||
     typeof value.settings.replaceDraft!=="boolean"||(value.enabled&&(typeof value.epoch!=="string"||!value.epoch)))
   throw Object.assign(Error("Invalid state response"),{diagnosticCode:"INVALID_RECORD"});
  return value;
 }
 function library(value){
  if(!value||!Number.isSafeInteger(value.revision)||value.revision<0||!Array.isArray(value.items)||
    !value.items.every(p=>p&&typeof p.id==="string"&&typeof p.name==="string"&&typeof p.prompt==="string"))
   throw Object.assign(Error("Invalid saved prompt response"),{diagnosticCode:"INVALID_LIBRARY"});
  return value;
 }
 return {
  // Session identity is assigned exclusively by the background bridge using
  // the browser's sender metadata. The runtime's id argument is not sent.
  async read(_id){return record(await request("read"))},
  async saveSettings(_id,revision,value){return record(await request("saveSettings",{revision,value}))},
  async clearSettings(_id,revision){
   const v=record(await request("clearSettings",{revision}));
   if(v.enabled||v.revision!==revision+1||v.settings.startingPrompt!==""||v.checkpoint!==null)throw Error("Settings clear not confirmed");
   return v;
  },
  async arm(_id,revision){const v=record(await request("arm",{revision}));if(!v.enabled)throw Error("Enable not confirmed");return v},
  async stop(_id){const v=record(await request("stop"));if(v.enabled)throw Error("Stop not confirmed");return v},
  async checkpoint(_id,epoch,revision,value){
   const v=record(await request("checkpoint",{epoch,revision,value}));
   if(!v.enabled||v.epoch!==epoch||v.revision!==revision+1||!v.checkpoint)throw Error("Checkpoint not confirmed");
   return v;
  },
  async acquireAction(_id,epoch,revision){
   const v=await request("acquireAction",{epoch,revision});
   if(v===null)return null;
   if(!v||!Number.isFinite(v.issuedAt)||!Number.isFinite(v.expiresAt)||v.expiresAt<=v.issuedAt)throw Error("Invalid action window");
   return v;
  },
  async authorize(_id,epoch,revision){return (await request("authorize",{epoch,revision}))===true},
  async listPresets(){return library(await request("listPresets"))},
  async savePreset(revision,value){const v=library(await request("savePreset",{revision,value}));if(!v.preset||!v.items.some(p=>p.id===v.preset.id))throw Error("Saved prompt not confirmed");return v},
  async deletePreset(revision,id){const v=library(await request("deletePreset",{revision,id}));if(v.items.some(p=>p.id===id))throw Error("Deletion not confirmed");return v}
 };
}
if(typeof module!=="undefined")module.exports={installBackgroundTransport,createStateTransport};
