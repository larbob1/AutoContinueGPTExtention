"use strict";
(()=>{
 if(globalThis.__autocontinueSimpleV2)return;
 globalThis.__autocontinueSimpleV2=true;
 const defaults=()=>({startingPrompt:"",repeatingPrompt:"great let's continue",replaceDraft:false});
 let settings=defaults(),presets=[],libraryReady=false,panel=null,notice="",settingsVersion=0,libraryVersion=0,userCommand=0;
 const log=[];let lastStatus=null;
 const channel="autocontinue:simple:v2";
 async function request(type,fields={}){
  let timer;
  try{
   const result=await Promise.race([browser.runtime.sendMessage({channel,type,...fields}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Storage request timed out")),3000)})]);
   if(result?.ok!==true)throw Error(result?.error||"Saved settings unavailable");
   return result.value;
  }finally{clearTimeout(timer)}
 }
 function publish(){
  const s=loop.state();
  if(s.status!==lastStatus){lastStatus=s.status;log.push(new Date().toISOString()+" "+s.status);if(log.length>100)log.shift()}
  panel?.setState({...s,ready:true,settings,presets,libraryReady,storageNotice:notice,log:[...log]});
 }
 const page=createChatPage({document,window,editingPanel:()=>panel?.isEditing()===true});
 async function rollover(config,alive){
  const url=new URL(location.href),temp=url.searchParams.getAll("temporary-chat");
  if(!/^\/c\/[^/]+\/?$/.test(url.pathname)||temp.length>1||temp.length===1&&temp[0]!=="true")return false;
  const target=temp.length?"/?temporary-chat=true":"/";
  try{
   if(await request("handoff",{settings:config,target})!==true)return false;
   if(!alive()||page.block()!=="context"||page.generating()||page.draft()||page.attachment()){
    void request("cancelHandoff").catch(()=>{});return false;
   }
   location.assign(target);return true;
  }catch{void request("cancelHandoff").catch(()=>{});return false}
 }
 const loop=createLoop({page,rollover,notify:publish});
 function storageNotice(s){notice=s;publish()}
 function remember(config){
  const version=++settingsVersion;settings={...config};publish();
  void request("saveSettings",{settings:config}).then(()=>{
   if(version===settingsVersion)storageNotice("");
  },()=>{
   if(version===settingsVersion)storageNotice("Current prompts remain usable; settings could not be saved.");
  });
 }
 async function onAction(type,payload={}){
  try{
   if(type==="enable"){
    userCommand++;
    if(!loop.start(payload))return {ok:false,error:"Enter a repeating prompt or stop the current run."};
    remember(payload);return {ok:true,message:"Enabled. Edits apply to the next run."};
   }
   if(type==="stop"){
    userCommand++;loop.stop();void request("cancelHandoff").catch(()=>{});
    return {ok:true,message:"Stopped."};
   }
   if(type==="save-settings"||type==="clear-settings"){
    const version=++settingsVersion,next=await request(type==="save-settings"?"saveSettings":"clearSettings",{settings:payload});
    if(version===settingsVersion){settings=next;storageNotice("")}
    return {ok:true,state:{settings},message:type==="clear-settings"?"Chat settings cleared; saved prompts preserved.":"Saved."};
   }
   if(type==="save-preset"||type==="delete-preset"){
    const version=++libraryVersion,next=await request(type==="save-preset"?"savePreset":"deletePreset",payload);
    if(version===libraryVersion){presets=next.items;libraryReady=true;storageNotice("")}
    return {ok:true,preset:next.preset,state:{presets},message:type==="delete-preset"?"Deleted.":"Saved."};
   }
   return {ok:false,error:"Unsupported action"};
  }catch(error){return {ok:false,error:error?.message||"Settings unavailable"}}
 }
 let preference=null;
 panel=AutoContinuePanel.mountPanel({onAction,initial:{ready:true},onCollapse:value=>preference?.save(value)});
 document.body.append(panel.host);publish();
 if(browser.storage?.local){
  preference=AutoContinuePanel.createCollapsePreference({storage:browser.storage.local,onChange:value=>panel.setCollapsed(value)});
  void preference.load();
 }
 const initialSettingsVersion=settingsVersion,initialLibraryVersion=libraryVersion,initialCommand=userCommand;
 void request("readSettings").then(value=>{
  if(settingsVersion===initialSettingsVersion){settings=value;publish()}
 },()=>storageNotice("Saved chat settings unavailable; you can still type and Enable."));
 void request("listPresets").then(value=>{
  if(libraryVersion===initialLibraryVersion){presets=value.items;libraryReady=true;publish()}
 },()=>storageNotice("Saved prompt library unavailable; custom prompts still work."));
 // Only explicit conversation rollover resumes across documents.
 void request("consumeHandoff").then(config=>{
  if(config&&userCommand===initialCommand&&!loop.state().enabled){settings=config;publish();loop.start(config)}
 },()=>{});
 browser.runtime.onMessage.addListener(m=>{
  if(m?.channel===channel&&m.type==="stop"){void onAction("stop");return Promise.resolve(true)}
  return undefined;
 });
 window.addEventListener("pagehide",()=>{userCommand++;loop.stop()});
 setInterval(()=>{if(!panel.host.isConnected&&document.body)document.body.append(panel.host)},1000);
})();
