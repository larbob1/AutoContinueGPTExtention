"use strict";
const Panel=require("../panel.js");
const {createSettingsService}=require("../background.js");
async function runInterfaceTests(Panel,createSettingsService){
 const results=[],check=(v,n)=>{if(!v)throw Error(n);results.push(n)};
 const ids=["starter","repeat","name","replace","expand-starter","presets","clear-settings","enable","stop","save-preset","delete-preset","save-settings","status","storage-note","count","log","starter-dialog","starter-slot","expanded-slot","close-editor","done-editor","feedback","copy-log","body","collapse"];
 const elements={};
 for(const id of ids){
  const listeners={};
  elements[id]={id,value:"",checked:false,disabled:false,open:false,style:{},classList:{toggle(){}},addEventListener(t,fn){listeners[t]=fn},fire(t){listeners[t]?.({isTrusted:true,preventDefault(){}})},setAttribute(){},replaceChildren(){},append(){},focus(){}};
 }
 const root={innerHTML:"",getElementById:id=>elements[id],querySelector:()=>({classList:{toggle(){}}})};
 const doc={createElement:tag=>tag==="div"?{attachShadow:()=>root,remove(){}}:{value:"",textContent:""}};
 const c=Panel.controls({ready:false,libraryReady:false,pending:true,dirty:true,validSettings:true});
 check(c.edit&&c.enable&&!c.saveSettings,"loading or pending storage does not lock editing or Enable");
 check(Panel.controls({enabled:true,validSettings:true}).edit&&Panel.controls({enabled:true}).stop,"active run retains editing and Stop");
 check(Panel.validateSettings({startingPrompt:"",repeatingPrompt:"next"}).repeatingPrompt==="next","blank starter valid");
 const oldDoc=globalThis.document;globalThis.document=doc;
 try{
  const calls=[];let resolveSave;
  const ui=Panel.mountPanel({initial:{ready:false,libraryReady:false},onAction:(type,value)=>{
   calls.push({type,value});return type==="save-settings"?new Promise(r=>resolveSave=r):Promise.resolve({ok:true});
  }});
  check(!elements.starter.disabled&&!elements.repeat.disabled&&!elements.name.disabled,"all three mounted text fields editable before storage");
  elements.starter.value="typed";elements.repeat.value="repeat";elements.starter.fire("input");
  ui.setState({settings:{startingPrompt:"old",repeatingPrompt:"old-repeat",replaceDraft:false},ready:false});
  check(elements.starter.value==="typed"&&elements.repeat.value==="repeat","late load preserves unsaved edits");
  elements["save-settings"].fire("click");
  check(!elements.starter.disabled&&!elements.enable.disabled,"pending save does not disable text or Enable");
  elements.enable.fire("click");
  check(calls.at(-1).type==="enable"&&calls.at(-1).value.startingPrompt==="typed","Enable submits live form snapshot without saving");
  ui.setState({enabled:true,status:"Waiting"});elements.stop.fire("click");
  check(calls.at(-1).type==="stop"&&!elements.starter.disabled,"Stop available during pending save");
  elements.starter.value="new edits";
  resolveSave({ok:true,state:{settings:{startingPrompt:"typed",repeatingPrompt:"repeat",replaceDraft:false}}});
  await Promise.resolve();await Promise.resolve();
  check(elements.starter.value==="new edits"&&!elements.starter.disabled,"late save never overwrites newer typing");
 }finally{globalThis.document=oldDoc}
 let seq=0,now=1000;
 const disk={},mem={},tokens={};
 const area=o=>({get:async k=>Object.fromEntries((Array.isArray(k)?k:[k]).map(key=>[key,o[key]])),set:async v=>Object.assign(o,JSON.parse(JSON.stringify(v))),remove:async k=>{delete o[k]}});
 const api={storage:{local:area(disk),session:area(mem)},sessions:{getTabValue:async id=>tokens[id],setTabValue:async(id,k,v)=>{tokens[id]=v}}};
 const svc=createSettingsService({api,makeId:()=>"id-"+(++seq),clock:()=>now});
 const sender=(id,path="/")=>({frameId:0,tab:{id},url:"https://chatgpt.com"+path});
 const call=(type,fields={},id=1,path="/")=>svc.handle({type,...fields},sender(id,path));
 const s={startingPrompt:"first",repeatingPrompt:"next",replaceDraft:false};
 check((await call("readSettings")).startingPrompt==="","fresh tab defaults");
 await call("saveSettings",{settings:s});
 check((await call("readSettings")).startingPrompt==="first"&&(await call("readSettings",{},2)).startingPrompt==="","per-tab settings retained and isolated");
 const p=await call("savePreset",{name:"Project",prompt:"prompt"});
 check((await call("listPresets",{},2)).items[0].id===p.preset.id,"global preset library preserved");
 const updated=await call("savePreset",{id:p.preset.id,name:"Project",prompt:"edited"});
 check(updated.preset.id===p.preset.id&&updated.preset.prompt==="edited","preset update preserves identity");
 await call("clearSettings");
 check((await call("listPresets")).items.length===1,"clear chat settings does not clear presets");
 await call("handoff",{settings:s,target:"/"},1,"/c/test");
 check((await call("consumeHandoff",{},2))===null,"rollover not transferred between tabs");
 check((await call("consumeHandoff")).startingPrompt==="first"&&(await call("consumeHandoff"))===null,"rollover consumed once");
 await call("handoff",{settings:s,target:"/"},1,"/c/test");await call("cancelHandoff");
 check(await call("consumeHandoff")===null,"Stop cancels pending rollover");
 await call("handoff",{settings:s,target:"/"},1,"/c/test");now+=60001;
 check(await call("consumeHandoff")===null,"expired rollover cannot start");
 let rejected=false;try{await call("handoff",{settings:s,target:"/"},1,"/g/g-test/c/test")}catch{rejected=true}
 check(rejected,"scoped chat cannot roll into unrelated ordinary chat");
 return results;
}
runInterfaceTests(Panel,createSettingsService).then(r=>{for(const n of r)console.log("PASS "+n);console.log(r.length+" checks passed")}).catch(e=>{console.error(e);process.exitCode=1});
