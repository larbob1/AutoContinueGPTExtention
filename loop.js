"use strict";
// Tab-local continuation. No background permission round trips before sending.
function createLoop({page,sleep=ms=>new Promise(r=>setTimeout(r,ms)),clock=Date.now,notify=()=>{},rollover=async()=>false}){
 let active=null,status="Off",count=0,lastJob=Promise.resolve();
 const state=()=>({enabled:!!active,status,count});
 function report(s){if(s!==status){status=s;notify(state())}}
 function stop(reason="Off"){active=null;status=reason;notify(state())}
 const alive=r=>active===r;
 const change=(r,s)=>{if(alive(r))report(s)};
 const changed=(before,after)=>!!after&&(after.node!==before?.node||after.text!==before?.text);
 async function gate(r){
  while(alive(r)){
   const problem=page.block();
   if(problem==="usage"){stop("Usage limit reached; stopped until you choose to enable again after availability returns");return false}
   if(problem==="context"){
    if(page.generating()||page.attachment()||page.draft()){stop("Conversation full; protected draft or active reply. Open a new chat manually.");return false}
    change(r,"Conversation full; opening a new chat");
    const ok=await rollover(r.settings,()=>alive(r));
    if(alive(r))stop(ok?"Opening new chat":"Conversation full; open a new chat manually");
    return false;
   }
   if(problem!=="error")return true;
   change(r,"ChatGPT reports an error; waiting for recovery");
   await sleep(500);
  }
  return false;
 }
 async function wait(r,condition){
  while(alive(r)){
   if(!await gate(r)||!alive(r))return null;
   const result=condition();if(result)return result;
   await sleep(500);
  }
  return null;
 }
 async function ready(r){
  let idleSince=null;
  return wait(r,()=>{
   if(page.generating()||!page.editor()||page.editingPanel()){idleSince=null;change(r,"Waiting for chat to be ready");return null}
   if(page.attachment()){idleSince=null;change(r,"Attachment protected; waiting for removal");return null}
   if(page.draft()&&!r.settings.replaceDraft){idleSince=null;change(r,"Unsent draft protected; clear it or enable Replace");return null}
   idleSince??=clock();
   return clock()-idleSince>=2000?page.editor():null;
  });
 }
 async function send(r,box,prompt,version,before){
  const deadline=clock()+2500;
  const owned=()=>page.editor()===box&&page.draft(box)===prompt.trim()&&page.userVersion()===version;
  while(alive(r)&&clock()<deadline){
   if(!await gate(r)||!alive(r))return false;
   if(page.generating()||changed(before,page.latestReply()))return true;
   if(!owned()||page.attachment())return false;
   const {button}=page.sendControl();
   if(button&&!page.editingPanel()&&!page.generating()&&!page.block()&&owned()&&alive(r)){
    page.click(button);return true;
   }
   await sleep(100);
  }
  // A fallback is allowed only before any click, and never when the
  // site's recognized Send control is explicitly disabled.
  if(alive(r)&&await gate(r)&&alive(r)&&owned()&&!page.generating()&&!page.attachment()&&!page.editingPanel()&&!page.block()){
   const control=page.sendControl();
   if(control.button){page.click(control.button);return true}
   if(!control.blocked){page.enter(box);return true}
  }
  return false;
 }
 async function loop(r){
  let first=true;
  while(alive(r)){
   const box=await ready(r);if(!box||!alive(r))return;
   const prompt=first&&page.blank()&&r.settings.startingPrompt.trim()?r.settings.startingPrompt:r.settings.repeatingPrompt;
   const before=page.latestReply(),version=page.userVersion();
   if(!alive(r)||page.generating()||page.attachment()||page.block()||page.editor()!==box||page.editingPanel())continue;
   if(page.draft(box)&&!r.settings.replaceDraft)continue;
   page.write(box,prompt);
   const deadline=clock()+3000;
   while(alive(r)&&page.editor()===box&&page.draft(box)!==prompt.trim()&&page.userVersion()===version&&clock()<deadline){
    if(!await gate(r)||!alive(r))return;await sleep(100);
   }
   if(!alive(r))return;
   change(r,"Sending prompt");
   const attempted=await send(r,box,prompt,version,before);
   if(!alive(r))return;
   // A generation or a new assistant reply is sufficient. Do not read
   // historic user messages or require server message IDs.
   let sawReply=page.generating()||changed(before,page.latestReply());
   if(!sawReply)change(r,attempted?"Waiting for reply; no duplicate send":"Prompt not sent; click Send manually or Stop");
   await wait(r,()=>{sawReply=page.generating()||changed(before,page.latestReply());return sawReply});
   if(!alive(r))return;
   change(r,"Waiting for reply to finish");
   let idleSince=null;
   await wait(r,()=>{
    if(page.generating()||!page.editor()){idleSince=null;return false}
    idleSince??=clock();return clock()-idleSince>=2000;
   });
   if(!alive(r))return;
   count++;notify(state());first=false;
  }
 }
 function start(settings){
  if(active||typeof settings?.repeatingPrompt!=="string"||!settings.repeatingPrompt.trim())return false;
  const run={settings:{startingPrompt:typeof settings.startingPrompt==="string"?settings.startingPrompt:"",repeatingPrompt:settings.repeatingPrompt,replaceDraft:settings.replaceDraft===true}};
  active=run;count=0;status="Waiting for chat to be ready";notify(state());
  lastJob=loop(run).catch(error=>{if(alive(run))stop(error?.message||"Automation stopped; check composer")});
  return true;
 }
 return {start,stop,state,settled:()=>lastJob};
}
function createChatPage({document,window,editingPanel=()=>false}){
 const visible=e=>!!e&&e.getClientRects().length>0&&!e.closest("[hidden],[aria-hidden='true'],[inert]");
 const find=s=>Array.from(document.querySelectorAll(s)).find(visible);
 const editor=()=>find('#prompt-textarea[contenteditable="true"], textarea#prompt-textarea, form[data-chatgpt-composer] [contenteditable="true"]');
 const sendSelectors=['button[data-testid="send-button"]','button[data-testid="composer-send-button"]','button[aria-label="Send prompt" i]','button[aria-label="Send message" i]','button#composer-submit-button'];
 const sendControl=()=>{
  let blocked=false;
  for(const selector of sendSelectors){
   for(const button of Array.from(document.querySelectorAll(selector)).filter(visible)){
    if(button.closest("[data-message-author-role],nav,aside,[role='dialog']")||/stop|voice|dictat/i.test((button.getAttribute("aria-label")||"")+" "+(button.getAttribute("data-testid")||"")))continue;
    if(!button.disabled&&button.getAttribute("aria-disabled")!=="true")return {button,blocked:false};
    blocked=true;
   }
  }
  return {button:null,blocked};
 };
 const generating=()=>!!find('button[data-testid="stop-button"],button[data-testid="stop-generating-button"],button[aria-label="Stop generating" i],button[aria-label="Stop streaming" i],button[aria-label="Stop response" i],form[data-chatgpt-composer] button[aria-label="Stop" i],#composer-submit-button[aria-label="Stop" i],.result-streaming,[data-is-streaming="true"],[data-streaming="true"]');
 const latestReply=()=>{const node=Array.from(document.querySelectorAll('[data-message-author-role="assistant"],[data-conversation-role="assistant"]')).at(-1);return node?{node,text:node.textContent}:null};
 const draft=(box=editor())=>box?(box.tagName==="TEXTAREA"?box.value:box.innerText||box.textContent||"").trim():"";
 const attachment=()=>Array.from(document.querySelectorAll('[data-testid*="file-preview"],[data-testid*="upload-progress"],[data-attachment-id],[aria-label*="remove attachment" i],[aria-label*="remove file" i]')).some(e=>visible(e)&&!e.closest("[data-message-author-role],[data-conversation-role],nav,aside"));
 function block(){
  const alerts=Array.from(document.querySelectorAll('[role="alert"],[data-testid="error-message"],[data-testid*="rate-limit"],[data-testid*="usage-limit"]')).filter(e=>visible(e)&&!e.closest("[data-message-author-role],[data-conversation-role]")).map(e=>(e.innerText||e.textContent||"").trim());
  if(alerts.some(t=>/^(?:too many requests|(?:usage|rate|message) limit (?:reached|exceeded)|you(?:'|’)ve (?:reached|hit) (?:your |the )?(?:usage|message|rate|(?:free|plus|pro|go) plan) limit)/i.test(t)))return "usage";
  if(alerts.some(t=>/^(?:this conversation (?:has reached|is at) (?:its |the )?(?:maximum|limit)|you(?:'|’)ve reached the maximum length for this conversation)/i.test(t)))return "context";
  if(alerts.some(t=>/^(?:something went wrong|network error|failed to send)/i.test(t)))return "error";
  return null;
 }
 let version=0,writing=false;
 for(const type of ["beforeinput","paste","drop"])document.addEventListener(type,e=>{
  const box=editor();if(!writing&&e.isTrusted&&box&&e.composedPath().includes(box))version++;
 },true);
 function write(box,text){
  writing=true;
  try{
   box.focus();
   if(box.tagName==="TEXTAREA"){
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,"value").set.call(box,text);
    box.dispatchEvent(new window.Event("input",{bubbles:true}));
   }else{
    const range=document.createRange();range.selectNodeContents(box);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    if(!document.execCommand("insertText",false,text))throw Error("Could not enter prompt. Press Enable to retry.");
   }
   box.dispatchEvent(new window.InputEvent("input",{bubbles:true,composed:true,inputType:"insertText",data:text}));
  }finally{writing=false}
 }
 function enter(box){
  box.focus();
  const options={key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true,composed:true};
  box.dispatchEvent(new window.KeyboardEvent("keydown",options));
  box.dispatchEvent(new window.KeyboardEvent("keyup",options));
 }
 return {editor,sendControl,generating,latestReply,draft,attachment,block,write,enter,click:button=>button.click(),editingPanel,userVersion:()=>version,blank:()=>window.location.pathname==="/"&&!latestReply()};
}
if(typeof module!=="undefined")module.exports={createLoop,createChatPage};
