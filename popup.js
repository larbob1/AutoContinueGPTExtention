'use strict';
const $ = id => document.getElementById(id);
const initial = $('initial'), repeat = $('repeat'), replace = $('replace'), rollover = $('rollover'), name = $('name'), picker = $('presets');
const defaults = () => ({startingPrompt:'', repeatingPrompt:"great let's continue", replaceDraft:false,autoRollover:false});
const key = 'autocontinue:v1:library';
let tabId, settingsKey, selected='', library={revision:0,items:[]}, edited=false, pending=false, running=false;
let formVersion=0, settingsWrite=Promise.resolve(), commandVersion=0;
const values=()=>({startingPrompt:initial.value,repeatingPrompt:repeat.value,replaceDraft:replace.checked,autoRollover:rollover.checked});
function show(s){initial.value=s.startingPrompt??'';repeat.value=s.repeatingPrompt??"great let's continue";replace.checked=s.replaceDraft===true;rollover.checked=s.autoRollover===true;}
function notice(s){$('notice').textContent=s;}
function mark(){edited=true;formVersion++;}
for(const e of [initial,repeat,replace,rollover,name]) e.addEventListener('input',mark);
show(defaults());
function controls(){$('start').disabled=pending||running;$('stop').disabled=false;}
controls();
async function command(message){
  if(tabId==null)throw Error('Open ChatGPT and reopen AutoContinue.');
  try{return await browser.tabs.sendMessage(tabId,message,{frameId:0});}
  catch{throw Error('Refresh the ChatGPT tab, then reopen AutoContinue.');}
}
let updating=false;
async function update(){
 if(updating||pending)return; updating=true;const version=commandVersion;
 try{const s=await command({type:'status'});if(version!==commandVersion||pending)return;
 running=s.running===true;$('status').textContent=s.status;$('count').textContent=`${s.count||0} completed`;$('log').value=(s.log||[]).join('\n');controls();}
 catch(e){if(version===commandVersion&&!pending){$('status').textContent=e.message;controls();}}
 finally{updating=false;}
}
async function readLibrary(){
 const obj=await browser.storage.local.get([key,'agentPresets:v1']);
 let v=obj[key];if(v===undefined){const legacy=obj['agentPresets:v1'];v={revision:0,items:Array.isArray(legacy?.items)?legacy.items.map(p=>({id:p.id,name:p.label,prompt:p.prompt})):[]};}
 if(!Array.isArray(v?.items)||!v.items.every(p=>typeof p.id==='string'&&typeof p.name==='string'&&typeof p.prompt==='string'))throw Error('Saved prompt library unavailable.');return v;
}
function renderLibrary(){
 picker.replaceChildren(new Option('Custom prompt',''));
 for(const p of library.items)picker.add(new Option(p.name,p.id));
 if(!library.items.some(p=>p.id===selected))selected='';picker.value=selected;
}
picker.addEventListener('change',()=>{selected=picker.value;const p=library.items.find(p=>p.id===selected);if(p){name.value=p.name;initial.value=p.prompt;}else name.value='';mark();});
$('expand').onclick=()=>{const expanded=initial.classList.toggle('expanded');$('expand').textContent=expanded?'Shrink':'Expand';$('expand').setAttribute('aria-expanded',String(expanded));};
function saveSettings(s){
 // Persist for convenience only, never delay Enable or Stop.
 const job=settingsWrite.catch(()=>{}).then(async()=>{if(!settingsKey)throw Error('Settings storage not ready.');const old=(await browser.storage.local.get(settingsKey))[settingsKey];await browser.storage.local.set({[settingsKey]:{version:1,revision:(old?.revision||0)+1,settings:s,enabled:false,epoch:null,checkpoint:null,progress:null}});});settingsWrite=job;return job;
}
$('start').onclick=async()=>{
 const s=values();if(!s.repeatingPrompt.trim()){notice('Enter a repeating prompt.');return;}
 const version=++commandVersion;pending=true;controls();notice('');
 try{const state=await command({type:'start',initial:s.startingPrompt,repeat:s.repeatingPrompt,replaceDraft:s.replaceDraft,autoRollover:s.autoRollover});if(version!==commandVersion)return;running=state.running===true;$('status').textContent=state.status;void saveSettings(s).catch(()=>notice('Run started; settings could not be saved.'));}
 catch(e){if(version===commandVersion)notice(e.message);}
 finally{if(version===commandVersion){pending=false;controls();void update();}}
};
$('stop').onclick=async()=>{
 const version=++commandVersion;pending=true;controls();
 try{const s=await command({type:'stop'});if(version===commandVersion){running=s.running===true;$('status').textContent=s.status;}}
 catch(e){if(version===commandVersion)notice(e.message);}
 finally{if(version===commandVersion){pending=false;controls();void update();}}
};
$('saveSettings').onclick=async()=>{try{await saveSettings(values());notice('Chat settings saved.');}catch(e){notice(e.message);}};
$('clearSettings').onclick=async()=>{const version=formVersion;try{await saveSettings(defaults());if(version===formVersion){show(defaults());mark();}notice('Settings cleared. Saved prompts preserved.');}catch(e){notice(e.message);}};
let presetBusy=false;
async function mutatePreset(remove){
 if(presetBusy)return;presetBusy=true;const chosen=selected, label=name.value.trim(), text=initial.value;
 try{
  const v=await readLibrary(),items=v.items.slice(),i=items.findIndex(p=>p.id===chosen);
  if(remove){if(i<0)throw Error('Select a saved prompt first.');items.splice(i,1);selected='';}
  else{if(!label||!text.trim())throw Error('Enter a prompt name and starting prompt.');if(items.some((p,j)=>j!==i&&p.name.toLowerCase()===label.toLowerCase()))throw Error('A saved prompt already uses that name.');const p={id:i<0?crypto.randomUUID():items[i].id,name:label,prompt:text};if(i<0)items.push(p);else items[i]=p;selected=p.id;}
  library={revision:(v.revision||0)+1,items};await browser.storage.local.set({[key]:library});renderLibrary();notice(remove?'Deleted.':'Saved prompt.');
 }catch(e){notice(e.message);}finally{presetBusy=false;}
}
$('savePreset').onclick=()=>mutatePreset(false);$('deletePreset').onclick=()=>mutatePreset(true);
$('copyLog').onclick=async()=>{try{await navigator.clipboard.writeText($('log').value);notice('Log copied.');}catch{$('log').focus();$('log').select();}};
// Neither settings nor presets can lock a native text field.
void (async()=>{try{const [tab]=await browser.tabs.query({active:true,currentWindow:true});tabId=tab?.id;if(tabId==null)throw Error('Open ChatGPT.');void update();
 const idKey='autocontinue-tab-identity-v1';let token=await browser.sessions.getTabValue(tabId,idKey);if(!token){token=crypto.randomUUID();await browser.sessions.setTabValue(tabId,idKey,token);}settingsKey='autocontinue:v1:tab:'+token;
 const stored=await browser.storage.local.get([settingsKey,'initial','repeat']);const saved=stored[settingsKey]?.settings;if(!edited){show(saved||{...defaults(),startingPrompt:stored.initial??'',repeatingPrompt:stored.repeat??defaults().repeatingPrompt});}}
 catch(e){notice('Saved settings unavailable; prompts are still editable.');}
})();
void readLibrary().then(v=>{if(!presetBusy){library=v;renderLibrary();}},()=>notice('Saved prompt library unavailable.'));
setInterval(update,500);
