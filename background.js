"use strict";
function createSettingsService({api,makeId=()=>crypto.randomUUID(),clock=Date.now}){
 const local=api.storage.local,session=api.storage.session,prefix="autocontinue:v1:",libraryKey=prefix+"library",handoffKey=id=>prefix+"handoff:"+id;
 const defaults=()=>({startingPrompt:"",repeatingPrompt:"great let's continue",replaceDraft:false});
 const valid=s=>s&&typeof s.startingPrompt==="string"&&typeof s.repeatingPrompt==="string"&&typeof s.replaceDraft==="boolean";
 const clean=s=>({startingPrompt:s.startingPrompt,repeatingPrompt:s.repeatingPrompt,replaceDraft:s.replaceDraft});
 const configured=s=>valid(s)&&!!s.repeatingPrompt.trim();
 const lanes=new Map(),claims=new Map();
 function serial(key,fn){const job=(lanes.get(key)||Promise.resolve()).then(fn),tail=job.catch(()=>{});lanes.set(key,tail);tail.then(()=>{if(lanes.get(key)===tail)lanes.delete(key)});return job}
 function source(sender){
  if(sender?.frameId!==0||!Number.isInteger(sender?.tab?.id))throw Error("Invalid tab");
  const match=/^(https:\/\/(?:chatgpt\.com|chat\.openai\.com))(\/[^#]*)(?:#.*)?$/.exec(sender.url||"");
  if(!match)throw Error("Unsupported page");
  return {id:sender.tab.id,origin:match[1],path:match[2]};
 }
 async function tabKey(id){
  const key="autocontinue-tab-identity-v1";let token=await api.sessions.getTabValue(id,key);
  if(typeof token!=="string"||!/^[a-zA-Z0-9-]{1,100}$/.test(token)||claims.has(token)&&claims.get(token)!==id){
   token=makeId();await api.sessions.setTabValue(id,key,token);
  }
  claims.set(token,id);return prefix+"tab:"+token;
 }
 async function library(){
  const saved=await local.get([libraryKey,"agentPresets:v1"]),old=saved[libraryKey],legacy=saved["agentPresets:v1"];
  const value=old===undefined?(legacy===undefined?{revision:0,items:[]}:{revision:0,items:legacy.items?.map(p=>({id:p.id,name:p.label,prompt:p.prompt}))}):old;
  if(!Number.isSafeInteger(value?.revision)||value.revision<0||!Array.isArray(value.items)||!value.items.every(p=>typeof p?.id==="string"&&typeof p.name==="string"&&typeof p.prompt==="string"))throw Error("Saved prompt library unavailable");
  return value;
 }
 function targetFor(path){
  const [pathname,query=""]=path.split("?");
  if(!/^\/c\/[^/]+\/?$/.test(pathname))return null;
  const temp=query.split("&").filter(p=>decodeURIComponent(p.split("=")[0])==="temporary-chat");
  if(!temp.length)return "/";
  return temp.length===1&&temp[0]==="temporary-chat=true"?"/?temporary-chat=true":null;
 }
 function cancel(id){return serial("handoff:"+id,()=>session.remove(handoffKey(id)))}
 async function handle(m,sender){
  const {id,origin,path}=source(sender);
  switch(m.type){
   case "readSettings":case "saveSettings":case "clearSettings":
    return serial("settings:"+id,async()=>{
     const key=await tabKey(id),old=(await local.get(key))[key];
     if(m.type==="readSettings")return valid(old?.settings)?clean(old.settings):defaults();
     const settings=m.type==="clearSettings"?defaults():m.settings;
     if(m.type==="saveSettings"&&!configured(settings))throw Error("Enter a repeating prompt.");
     await local.set({[key]:{version:1,revision:(Number.isSafeInteger(old?.revision)?old.revision:0)+1,settings:clean(settings),enabled:false,epoch:null,checkpoint:null,progress:null}});
     return clean(settings);
    });
   case "listPresets":case "savePreset":case "deletePreset":
    return serial("presets",async()=>{
     const old=await library();if(m.type==="listPresets")return old;
     const items=old.items.slice();
     if(m.type==="deletePreset"){
      const i=items.findIndex(p=>p.id===m.id);if(i<0)throw Error("Saved prompt no longer exists.");items.splice(i,1);
      const next={revision:old.revision+1,items};await local.set({[libraryKey]:next});return next;
     }
     const name=typeof m.name==="string"?m.name.trim():"";
     if(!name||name.length>100||typeof m.prompt!=="string"||!m.prompt.trim())throw Error("Enter a prompt name and starting prompt.");
     const i=m.id==null?-1:items.findIndex(p=>p.id===m.id);
     if(m.id!=null&&i<0)throw Error("Saved prompt no longer exists.");
     if(items.some((p,j)=>j!==i&&p.name.toLowerCase()===name.toLowerCase()))throw Error("A saved prompt with that name already exists.");
     const preset={id:i<0?makeId():items[i].id,name,prompt:m.prompt};
     if(i<0)items.push(preset);else items[i]=preset;
     const next={revision:old.revision+1,items};await local.set({[libraryKey]:next});return {...next,preset};
    });
   case "handoff":
    return serial("handoff:"+id,async()=>{
     if(!configured(m.settings)||!m.target||targetFor(path)!==m.target)throw Error("Unsupported new-chat recovery");
     await session.set({[handoffKey(id)]:{origin,target:m.target,settings:clean(m.settings),at:clock()}});
     return true;
    });
   case "consumeHandoff":
    return serial("handoff:"+id,async()=>{
     const key=handoffKey(id),h=(await session.get(key))[key];
     if(h===undefined)return null;
     await session.remove(key);
     const age=clock()-h.at;
     return h.origin===origin&&h.target===path&&age>=0&&age<=60000&&configured(h.settings)?clean(h.settings):null;
    });
   case "cancelHandoff":await cancel(id);return true;
   default:throw Error("Unsupported request");
  }
 }
 return {handle,cancel};
}
if(typeof module!=="undefined")module.exports={createSettingsService};
if(typeof browser!=="undefined"){
 const service=createSettingsService({api:browser});
 browser.runtime.onMessage.addListener((message,sender)=>{
  if(message?.channel!=="autocontinue:simple:v2")return undefined;
  return service.handle(message,sender).then(value=>({ok:true,value}),error=>({ok:false,error:typeof error?.message==="string"&&/^(?:Enter|A saved prompt|Saved prompt|Unsupported)/.test(error.message)?error.message:"Saved settings unavailable"}));
 });
 browser.action.onClicked.addListener(tab=>{
  if(!Number.isInteger(tab.id)||!/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\//.test(tab.url||""))return;
  void service.cancel(tab.id).catch(()=>{});
  void browser.tabs.sendMessage(tab.id,{channel:"autocontinue:simple:v2",type:"stop"},{frameId:0}).catch(()=>{});
 });
 browser.tabs.onRemoved.addListener(id=>{void service.cancel(id).catch(()=>{})});
}
