"use strict";
const AutoContinuePanel=(()=>{
const MARKUP=`<style>
:host{all:initial;color-scheme:dark;font:14px/1.45 system-ui,sans-serif;position:fixed;z-index:2147483647;top:76px;right:14px;display:block;width:min(460px,calc(100vw - 28px))}
*,*::before,*::after{box-sizing:border-box}
.panel{background:#222;color:#f5f5f5;border:1px solid #424242;border-radius:14px;box-shadow:0 8px 30px #0005;max-height:calc(100vh - 92px);max-height:calc(100dvh - 92px);display:flex;flex-direction:column;overflow:hidden}
header{padding:16px 18px 12px;border-bottom:1px solid #383838}
.heading,.row,.actions{display:flex;align-items:center;gap:10px}.heading{justify-content:space-between}
h1{font-size:18px;font-weight:650;margin:0;letter-spacing:-.3px}h2{font-size:14px;margin:0 0 10px;font-weight:650}
small,.muted{color:#b5b5b5;font-size:12px}.status{display:flex;gap:8px;align-items:baseline;margin:8px 0;overflow-wrap:anywhere}
.dot{width:8px;height:8px;flex:none;align-self:center;border-radius:50%;background:#9b9b9b}.running .dot{background:#65d6a0}
button,input,select,textarea{font:inherit}button{min-height:38px;border:1px solid #555;background:#303030;color:#f5f5f5;border-radius:8px;padding:8px 13px;font-weight:600;cursor:pointer}
button:hover:not(:disabled){background:#414141}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid #9cddbd;outline-offset:2px}
button:disabled{opacity:.43;cursor:not-allowed}button.primary{background:#f2f2f2;color:#171717;border-color:#f2f2f2}button.primary:hover:not(:disabled){background:#dcdcdc}
button.stop:not(:disabled){color:#ffd5d5;border-color:#b85a5a;background:#512a2a}button.stop:hover:not(:disabled){background:#713434}
button.quiet{background:transparent;border-color:transparent;color:#c7c7c7}button.quiet:hover:not(:disabled){background:#383838}
button.danger{color:#f0aaaa}button.icon{padding:6px 10px;min-width:38px}
.controls{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.body{overflow-y:auto;overscroll-behavior:contain;padding:0 18px 16px;min-height:0}
section{padding:15px 0;border-bottom:1px solid #383838}section:last-child{border:0}
label{display:block;font-size:13px;font-weight:550;margin:10px 0 4px}
input,select,textarea{display:block;width:100%;border:1px solid #525252;background:#181818;color:#f5f5f5;padding:9px 10px;border-radius:8px;margin:4px 0;min-height:38px}
textarea{resize:vertical;min-height:144px;line-height:1.45}#repeat{min-height:76px}#log{min-height:120px;font:12px/1.5 ui-monospace,monospace}
.actions{flex-wrap:wrap;margin-top:10px}.actions button{flex:1 1 auto}.actions .quiet{flex:0 0 auto}
summary{font-weight:650;cursor:pointer;padding:4px 0}details[open] summary{margin-bottom:8px}
p{margin:6px 0;overflow-wrap:anywhere}.check{display:flex;align-items:flex-start;gap:8px;font-weight:400}.check input{width:16px;min-height:16px;height:16px;margin:2px 0 0;flex:none;accent-color:#80caa3}
.policy{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:8px 0}.policy div{background:#292929;border-radius:8px;padding:9px}.policy strong{display:block;font-size:16px}
#feedback{min-height:18px} [hidden]{display:none!important}
.prompt-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0 4px}.prompt-heading label{margin:0}
button.expand{min-height:28px;min-width:28px;padding:3px 5px;display:grid;place-items:center}
button.expand svg{width:15px;height:15px;display:block;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
dialog{color:#f5f5f5;background:#222;border:1px solid #555;border-radius:14px;box-shadow:0 12px 48px #0008;width:min(1000px,calc(100vw - 40px));max-width:calc(100vw - 40px);height:min(78vh,780px);max-height:calc(100vh - 40px);padding:18px;overflow:hidden}
dialog[open]{display:flex;flex-direction:column;gap:12px}dialog::backdrop{background:#0009}
dialog .editor-slot{display:flex;flex:1;min-height:0}dialog #starter{flex:1;min-height:0;resize:none;margin:0;line-height:1.55}
dialog .actions{justify-content:flex-end;margin:0}dialog .actions button{flex:0 0 auto}
</style>
<div class="panel">
<header><div class="heading"><h1>AutoContinue</h1><button type="button" class="quiet icon" id="collapse" aria-label="Collapse settings" aria-controls="body" aria-expanded="true">−</button></div>
<div class="status" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span><strong id="status">Off</strong><small id="count"></small></div>
<div class="controls"><button type="button" id="enable" class="primary" disabled>Enable</button><button type="button" id="stop" class="stop" disabled>Stop</button></div></header>
<div class="body" id="body">
<section><h2>Starting prompt</h2><label for="presets">Saved prompts</label><select id="presets"><option value="">Custom prompt</option></select>
<label for="name">Prompt name</label><input id="name" type="text" maxlength="100" placeholder="Name your prompt">
<div class="prompt-heading"><label for="starter">Starting prompt text</label><button type="button" class="quiet expand" id="expand-starter" title="Expand starting prompt" aria-label="Expand starting prompt" aria-haspopup="dialog" aria-controls="starter-dialog" disabled><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 2h4v4M14 2l-5 5M6 14H2v-4M2 14l5-5"/></svg></button></div><div id="starter-slot"><textarea id="starter" placeholder="Optional instructions for a new chat"></textarea></div>
<div class="actions"><button type="button" id="save-preset" class="primary">Save prompt</button><button type="button" id="delete-preset" class="quiet danger" disabled>Delete</button></div>
<p class="muted">Saved prompts are reusable across chats. A blank starting prompt uses the repeating prompt.</p></section>
<section><h2>Repeating prompt</h2><label for="repeat">Text to send after a finished response</label><textarea id="repeat" placeholder="great let's continue"></textarea>
<label class="check"><input type="checkbox" id="replace"><span>Replace existing unsent text automatically<br><small>Attachments are always protected.</small></span></label>
<div class="actions"><button type="button" id="save-settings" class="primary">Save chat settings</button><button type="button" id="clear-settings" class="quiet danger" disabled>Clear chat settings</button></div><p class="muted">Edits apply on the next Enable; saving is optional for the current run.</p><p class="muted" id="feedback" role="status"></p><p class="muted" id="storage-note" role="status"></p></section>
<section><details><summary>Recovery</summary><div class="policy"><div><small>Idle settling</small><strong>2 sec</strong></div><div><small>Unconfirmed send</small><strong>Manual</strong></div></div>
<p class="muted">Usage limits stop the run. Only an explicit conversation-length limit can open a new chat; protected drafts stay in place. An uncertain send waits for a reply or manual intervention.</p></details></section>
<section><details><summary>Diagnostics</summary><label for="log">Recent activity</label><textarea id="log" readonly></textarea><div class="actions"><button type="button" id="copy-log">Copy log</button></div></details></section>
</div><dialog id="starter-dialog" aria-labelledby="starter-dialog-title"><div class="heading"><h2 id="starter-dialog-title">Starting prompt editor</h2><button type="button" class="quiet icon" id="close-editor" aria-label="Close prompt editor">×</button></div><div class="editor-slot" id="expanded-slot"></div><p class="muted">Changes return to the main panel automatically. Save the prompt or chat settings there to keep them.</p><div class="actions"><button type="button" class="primary" id="done-editor">Done</button></div></dialog></div>`;
function validateSettings(s) {
  if (typeof s.startingPrompt!=="string") throw Error("Invalid starting prompt.");
  if (typeof s.repeatingPrompt!=="string" || !s.repeatingPrompt.trim()) throw Error("Enter a repeating prompt.");
  return {startingPrompt:s.startingPrompt,repeatingPrompt:s.repeatingPrompt,replaceDraft:!!s.replaceDraft};
}
function validatePreset(s) {
  const name=String(s.name||"").trim();
  if (!name || name.length>100) throw Error("Enter a prompt name (1–100 characters).");
  if (typeof s.prompt!=="string" || !s.prompt.trim()) throw Error("Enter a starting prompt.");
  return {id:s.id||null,name,prompt:s.prompt};
}
function sameSettings(a,b){
 return a===b||!!a&&!!b&&a.startingPrompt===b.startingPrompt&&a.repeatingPrompt===b.repeatingPrompt&&a.replaceDraft===b.replaceDraft;
}
function samePresets(a,b){
 return a===b||Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((p,i)=>p.id===b[i]?.id&&p.name===b[i]?.name&&p.prompt===b[i]?.prompt);
}
function controls({ready=false,libraryReady=ready,enabled=false,pending=false,dirty=false,selected=false,validPreset=false,validSettings=false}) {
  return {enable:!enabled&&validSettings,stop:enabled,
    edit:true,savePreset:!pending&&validPreset,
    deletePreset:!pending&&selected,saveSettings:!pending&&dirty&&validSettings,clearSettings:!pending};
}
// Store only a UI boolean, independently of run state. Coalesce changes
// while a write is pending and ignore a late initial read after user input.
function createCollapsePreference({storage,onChange,report=()=>{}}){
 const key="autocontinue:panel-collapsed:v1";
 let changed=false,desired=null,writing=false;
 async function load(){
  try{const data=await storage.get(key);if(!changed&&typeof data[key]==="boolean")onChange(data[key])}
  catch{report("Panel preference unavailable")}
 }
 async function drain(){
  if(writing)return;
  writing=true;
  try{
   while(desired!==null){
    const value=desired;desired=null;
    try{await storage.set({[key]:value})}
    catch{report("Panel preference not saved")}
   }
  }finally{writing=false}
 }
 function save(value){if(typeof value!=="boolean")return;changed=true;desired=value;void drain()}
 return {load,save};
}
function mountPanel({onAction,initial={},onCollapse=()=>{}}) {
  if(typeof onAction!=="function") throw TypeError("Panel requires an action handler");
  const host=document.createElement("div");
  host.id="autocontinue-firefox-panel";
  const root=host.attachShadow({mode:"closed"});root.innerHTML=MARKUP;
  const $=id=>root.getElementById(id);
  let data={ready:false,enabled:false,presets:[],settings:{startingPrompt:"",repeatingPrompt:"great let's continue",replaceDraft:false},...initial};
  let pending=false, selected="", disposed=false, actionGeneration=0;
  const editor=$("starter"), editorDialog=$("starter-dialog");
  function returnEditor(){
    if(editor.parentNode!==$("starter-slot")) $("starter-slot").append(editor);
    if(!disposed&&!$("expand-starter").disabled) $("expand-starter").focus();
  }
  function closeEditor(){
    if(editorDialog.open) editorDialog.close();
    returnEditor();
  }
  function expandEditor(){
    if($("expand-starter").disabled||editorDialog.open||disposed)return;
    const start=editor.selectionStart,end=editor.selectionEnd,direction=editor.selectionDirection,scroll=editor.scrollTop;
    $("expanded-slot").append(editor);
    try{
      editorDialog.showModal();editor.focus();editor.setSelectionRange(start,end,direction);editor.scrollTop=scroll;
    }catch(error){
      if(editorDialog.open)editorDialog.close();
      returnEditor();$("feedback").textContent="Could not expand editor.";
    }
  }
  // The host page shares the DOM. Programmatic page-generated clicks
  // must not authorize extension settings, enabling, or other actions.
  const userEvent=handler=>event=>{if(event.isTrusted===true&&!disposed)handler(event)};
  $("expand-starter").addEventListener("click",userEvent(expandEditor));
  $("close-editor").addEventListener("click",userEvent(closeEditor));
  $("done-editor").addEventListener("click",userEvent(closeEditor));
  editorDialog.addEventListener("cancel",event=>{event.preventDefault();closeEditor()});
  editorDialog.addEventListener("close",()=>{if(!editorDialog.open)returnEditor()});
  const value=()=>({startingPrompt:$("starter").value,repeatingPrompt:$("repeat").value,replaceDraft:$("replace").checked});
  const preset=()=>({id:selected||null,name:$("name").value,prompt:$("starter").value});
  const valid=(fn,v)=>{try{fn(v);return true}catch{return false}};
  const dirty=()=>!sameSettings(value(),data.settings);
  function sync(){
    const c=controls({...data,pending,dirty:dirty(),selected:!!selected,validPreset:valid(validatePreset,preset()),validSettings:valid(validateSettings,value())});
    for(const id of ["name","starter","repeat","replace","expand-starter"]) $(id).disabled=!c.edit;
    $("presets").disabled=!c.edit||data.libraryReady===false;
    $("clear-settings").disabled=!c.clearSettings;
    if(!c.edit&&editorDialog.open)closeEditor();
    for(const [id,flag] of [["enable","enable"],["stop","stop"],["save-preset","savePreset"],["delete-preset","deletePreset"],["save-settings","saveSettings"]]) $(id).disabled=!c[flag];
    $("status").textContent=data.status||(data.enabled?"Enabled":"Off");
    $("storage-note").textContent=data.storageNotice||"";
    $("count").textContent=Number.isInteger(data.count)?data.count+" completed"+(data.progressOverdue?" | 30+ min without response":""):"";
    $("count").title=Number.isInteger(data.progressMinutes)?data.progressMinutes+" minutes since last verified response or activation":"";
    $("count").style.color=data.progressOverdue?"#f0aaaa":"";
    root.querySelector(".panel").classList.toggle("running",data.enabled);
    if(Array.isArray(data.log)){
      const value=data.log.join("\n");
      if($("log").value!==value)$("log").value=value;
    }
  }
  function showPresets(){
    const picker=$("presets");picker.replaceChildren();
    for(const p of [{id:"",name:"Custom prompt"},...data.presets]){
      const option=document.createElement("option");option.value=p.id;option.textContent=p.name;picker.append(option);
    }
    if(!data.presets.some(p=>p.id===selected)) selected="";
    picker.value=selected;
  }
  function loadSettings(){const s=data.settings;$("starter").value=s.startingPrompt;$("repeat").value=s.repeatingPrompt;$("replace").checked=s.replaceDraft;}
  function setState(patch){
    if(disposed)return;
    const wasDirty=dirty(),presetsChanged=patch.presets&&!samePresets(data.presets,patch.presets),settingsChanged=patch.settings&&!sameSettings(data.settings,patch.settings);
    data={...data,...patch};
    // Ordinary poll updates must not recreate a select's options or move
    // the caret in unchanged prompt fields while the user is interacting.
    if(presetsChanged)showPresets();
    if(settingsChanged&&!wasDirty)loadSettings();
    sync();
  }
  async function action(type,payload,apply){
    const control=type==="enable"||type==="stop";
    if(disposed||pending&&!control)return;
    const generation=control?++actionGeneration:actionGeneration;
    if(!control){pending=true;sync()}
    try{
      const result=await onAction(type,payload);
      if(!result||result.ok!==true)throw Error(result?.error||"Action was not confirmed.");
      if(disposed||control&&generation!==actionGeneration)return;
      if(apply)apply(result);
      if(result.state)setState(result.state);
      $("feedback").textContent=result.message||"Saved.";
    }catch(error){if(!disposed&&(!control||generation===actionGeneration))$("feedback").textContent=String(error.message||error)}
    finally{if(!control)pending=false;if(!disposed)sync()}
  }
  $("presets").addEventListener("change",()=>{selected=$("presets").value;const p=data.presets.find(x=>x.id===selected);if(p){$("name").value=p.name;$("starter").value=p.prompt}else{$("name").value=""}sync()});
  for(const id of ["name","starter","repeat","replace"]) $(id).addEventListener("input",sync);
  $("save-preset").addEventListener("click",userEvent(()=>{if($("save-preset").disabled)return;const p=validatePreset(preset());void action("save-preset",p,result=>{if(result.preset?.id){selected=result.preset.id; if(result.state?.presets){data.presets=result.state.presets;showPresets()}}})}));
  $("delete-preset").addEventListener("click",userEvent(()=>{if(!$("delete-preset").disabled&&window.confirm("Delete this saved prompt?"))void action("delete-preset",{id:selected},()=>{selected="";$("name").value=""})}));
  $("save-settings").addEventListener("click",userEvent(()=>{if($("save-settings").disabled)return;const s=validateSettings(value());void action("save-settings",s,result=>{data.settings=result.state?.settings||s})}));
  $("clear-settings").addEventListener("click",userEvent(()=>{
    if($("clear-settings").disabled||!window.confirm("Clear this tab’s saved prompts and unsaved edits? Your reusable saved prompt library will be preserved."))return;
    const before=value();
    void action("clear-settings",{},result=>{
      if(result.state?.settings){const unchanged=sameSettings(value(),before);data.settings=result.state.settings;if(unchanged){selected="";$("name").value="";loadSettings();showPresets()}}
    });
  }));
  $("enable").addEventListener("click",userEvent(()=>{if(!$("enable").disabled)void action("enable",validateSettings(value()))}));
  $("stop").addEventListener("click",userEvent(()=>{if(!$("stop").disabled)void action("stop",{})}));
  $("copy-log").addEventListener("click",userEvent(async()=>{try{await navigator.clipboard.writeText($("log").value);$("feedback").textContent="Log copied."}catch{$("log").focus();$("log").select()}}));
  function setCollapsed(collapsed){
    if(disposed||typeof collapsed!=="boolean")return;
    if(collapsed&&editorDialog.open)closeEditor();
    $("body").hidden=collapsed;$("collapse").textContent=collapsed?"+":"−";
    $("collapse").setAttribute("aria-expanded",String(!collapsed));
    $("collapse").setAttribute("aria-label",collapsed?"Expand settings":"Collapse settings");
  }
  $("collapse").addEventListener("click",userEvent(()=>{const collapsed=!$("body").hidden;setCollapsed(collapsed);onCollapse(collapsed)}));
  loadSettings();showPresets();sync();
  return {host,setState,setCollapsed,isEditing:()=>["INPUT","TEXTAREA","SELECT"].includes(root.activeElement?.tagName),destroy(){disposed=true;closeEditor();host.remove()}};
}
return {mountPanel,createCollapsePreference,validateSettings,validatePreset,controls,sameSettings,samePresets,MARKUP};
})();
if(typeof module!=="undefined")module.exports=AutoContinuePanel;
