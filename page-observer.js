"use strict";
function classifyPage(raw,prior,operation={}){
 const supported=raw.supported===true, authenticated=raw.authenticated===true, online=raw.online===true;
 const turns=Array.isArray(raw.turns)?raw.turns:[];
 const known=raw.turnsKnown===true&&turns.every(t=>t&&["user","assistant"].includes(t.role)&&typeof t.id==="string"&&t.id&&typeof t.text==="string")&&new Set(turns.map(t=>t.id)).size===turns.length;
 const last=known?turns.at(-1):null;
 const user=known?[...turns].reverse().find(t=>t.role==="user"):null;
 const assistant=known?[...turns].reverse().find(t=>t.role==="assistant"):null;
 const busy=raw.generating===true?true:raw.generating===false&&raw.composerKnown===true?false:undefined;
 const blank=known&&raw.blankRoute===true&&turns.length===0&&raw.pageLoaded===true;
 const finished=known&&busy===false&&last?.role==="assistant"&&last.id===assistant?.id&&!!last.text.trim()&&!!user&&raw.completionMarker===true&&!raw.error;
 const expected=prior.expectedKind==="start"?prior.startingPrompt:prior.repeatingPrompt;
 const exact=typeof expected==="string"&&expected.length>0&&raw.draftText===expected;
 const owned=operation.pageId===raw.pageId&&operation.composerKey===raw.composerKey&&operation.owned===true&&exact;
 // Match the first user turn directly after the captured baseline, not
 // merely the newest turn whose text happens to equal the expected prompt.
 let candidate=null;
 if(known&&operation.baselineKnown===true){
  if(operation.baselineUserId==null&&operation.baselineAssistantId==null){
   candidate=turns[0];
  }else if(operation.baselineUserId&&operation.baselineAssistantId){
   const i=turns.findIndex(t=>t.role==="user"&&t.id===operation.baselineUserId);
   if(i>=0&&turns[i+1]?.role==="assistant"&&turns[i+1].id===operation.baselineAssistantId)candidate=turns[i+2];
  }
 }
 const matching=known&&operation.submitted===true&&!!user&&candidate?.role==="user"&&candidate.id===user.id&&user.id!==operation.baselineUserId&&user.text===expected&&operation.pageId===raw.pageId;
 const accepted=matching&&raw.draftText==="";
 // Deliberately do not infer a failed send from an empty composer, a generic
 // network notice, or elapsed time. Need a scoped rejection of this submission.
 const failure=known&&operation.submitted===true&&operation.baselineKnown===true&&owned&&raw.submitRejected===true&&raw.pageId===operation.pageId&&((user?.id||null)===(operation.baselineUserId||null))&&busy===false;
 const ready=supported&&authenticated&&online&&raw.pageLoaded===true&&raw.composerKnown===true&&known&&!raw.error&&raw.usageLimited===false;
 return {online,supported,authenticated,pageId:raw.pageId,conversationKey:raw.conversationKey,composerKey:raw.composerKey,
  ready,readyKey:blank?"blank":finished?last.id:null,busy,blank,responseComplete:!!finished,
  pageProblem:raw.pageProblem,navigationAllowed:raw.navigationAllowed,
  draft:typeof raw.draftText==="string"&&raw.draftText.length>0,ownedDraft:owned,exactPrompt:exact,sendReady:raw.sendEnabled===true,
  accepted:!!accepted,definiteSendFailure:!!failure,sameUnsentDraft:!!failure,newTurn:known&&operation.baselineKnown===true&&((user?.id||null)!==(operation.baselineUserId||null)),
  attachment:raw.attachment!==false,manualInteraction:raw.manualInteraction===true,contextFull:raw.contextFull===true,usageLimited:raw.usageLimited===true,
  serviceAvailable:raw.serviceAvailable===true&&raw.usageLimited===false, recoveryFailed:raw.navigationRejected===true,
  // Adapter uses monotonic guard revision derived from relevant DOM changes.
  guardToken:typeof raw.guardToken==="string"?raw.guardToken:"",
  latestUserId:user?.id||null,latestAssistantId:assistant?.id||null};
}
// The observer and final DOM effects must agree on the exact target.
const composerSendSelectors=["button[data-testid='send-button']","button[aria-label='Send prompt' i]","button[aria-label='Send message' i]","button[aria-label='Send' i]"];
const composerStopSelectors=["button[data-testid='stop-button']","button[data-testid='stop-generating-button']","button[aria-label*='stop generating' i]","button[aria-label*='stop streaming' i]","button[aria-label='Stop response' i]","#composer-submit-button[aria-label='Stop' i]"];
function composerVisible(e){return !!e&&e.isConnected&&e.getClientRects().length>0&&!e.closest("[hidden],[aria-hidden='true']")}
function composerNodes(root,selectors){
 return [...new Set(selectors.flatMap(s=>Array.from(root.querySelectorAll(s)).filter(composerVisible)))];
}
function findComposerTargets(document){
 const primary=Array.from(document.querySelectorAll("#prompt-textarea")).filter(composerVisible);
 const isEditor=e=>!!e&&!e.disabled&&!e.readOnly&&(e.tagName==="TEXTAREA"||e.isContentEditable===true);
 const scope=e=>e.closest("[data-type='unified-composer']")||e.closest("[data-chatgpt-composer]")||e.closest("form");
 const result=(editor,composer)=>{
  const buttons=composerNodes(composer,composerSendSelectors);
  return {editor,composer,send:buttons,button:buttons.length===1?buttons[0]:null,problem:null};
 };
 if(primary.length>1)return {problem:"editor-ambiguous"};
 if(primary.length===1&&isEditor(primary[0])){
  const composer=scope(primary[0]);
  return composer?result(primary[0],composer):{problem:"composer-unrecognized"};
 }
 // Alternate editors must belong to a recognized chat composer or a
 // form with a chat send/stop control. Never use generic page textboxes.
 const candidates=composerNodes(document,[
  "#mobile-composer-prompt","textarea[name='prompt-textarea']",
  "#prompt-textarea textarea","#prompt-textarea [contenteditable='true']",
  "form .ProseMirror[contenteditable='true']","form [contenteditable='true'][role='textbox']",
  "[data-type='unified-composer'] [contenteditable='true']",
  "[data-type='unified-composer'] textarea","[data-chatgpt-composer] [contenteditable='true']",
  "[data-chatgpt-composer] textarea"
 ]).filter(e=>isEditor(e)&&!e.closest("[data-message-author-role],nav,aside,[role='dialog'],[aria-modal='true']"));
 const scoped=candidates.map(editor=>({editor,composer:scope(editor)})).filter(({editor,composer})=>{
  if(!composer)return false;
  if(editor.closest("[data-type='unified-composer']")||editor.closest("[data-chatgpt-composer]"))return true;
  return composerNodes(composer,[...composerSendSelectors,...composerStopSelectors]).length>0;
 });
 if(scoped.length>1)return {problem:"editor-ambiguous"};
 if(scoped.length===1)return result(scoped[0].editor,scoped[0].composer);
 return {problem:primary.length||candidates.length?"composer-unrecognized":"editor-missing"};
}
// Rich-text editors can expose an empty paragraph or invisible caret marker
// as rendered text. Preserve any actual text exactly; only collapse an
// otherwise empty editor with no embedded objects or noneditable content.
function composerInteraction(document,event){
 const {editor,composer}=findComposerTargets(document);
 const path=event.composedPath();
 if(!editor||!composer)return ["beforeinput","paste","drop"].includes(event.type);
 return path.includes(editor)||path.includes(composer);
}
function readComposerDraft(editor){
 if(editor.tagName==="TEXTAREA")return editor.value;
 const rendered=editor.innerText??editor.textContent??"";
 const empty=s=>typeof s==="string"&&/^[\r\n\u200B\u2060\uFEFF]*$/.test(s);
 if(empty(rendered)&&empty(editor.textContent??rendered)&&
    editor.querySelectorAll("img,svg,canvas,video,audio,iframe,object,embed,input,button,hr,table,[contenteditable='false'],[data-attachment-id]").length===0)return "";
 // Some embedded objects have no rendered text. A nonempty sentinel
 // keeps them protected instead of treating the composer as empty.
 return rendered||editor.textContent||"\uFFFC";
}
function attachmentEvidence(node){
 const id=node.getAttribute("data-testid")||"",label=node.getAttribute("aria-label")||"";
 if(/remove (?:attachment|file)/i.test(label)||/file-preview|upload-progress|attachment-(?:card|preview|item|chip)/i.test(id))return true;
 // An add-file button is a permanent composer control, not a selected file.
 // Never ignore an attachment preview, remove control, or unknown container.
 const button=node.tagName==="BUTTON"||node.getAttribute("role")==="button";
 if(button&&(/^(?:attachment-button|attachments-button|attachment-picker|attachment-picker-button|add-attachment|add-attachment-button|composer-attachment-button|composer-attachments-button)$/i.test(id)||
  /^(?:add attachments?|attach files?|add files?|add photos and files|upload files?)$/i.test(label))){
  return Array.from(node.querySelectorAll("[data-testid*='file-preview'],[data-testid*='upload-progress'],[aria-label*='remove attachment' i],[aria-label*='remove file' i]")).some(composerVisible);
 }
 return true;
}
function readPage(document,env){
 const q=s=>Array.from(document.querySelectorAll(s));
 const visible=composerVisible;
 const all=s=>q(s).filter(visible);
 const text=e=>e?.innerText??e?.textContent??"";
 const target=findComposerTargets(document),editable=target.editor,composer=target.composer;
 const editorOk=!!editable&&!!composer;
 const local=s=>composer?Array.from(composer.querySelectorAll(s)).filter(visible):[];
 const send=target.send||[];
 // A visible stop control anywhere on the page is positive evidence of
 // generation. A composer replacement must not conceal that evidence.
 const stop=composerNodes(document,composerStopSelectors);
 const nodes=all("main [data-message-author-role]");
 const turns=nodes.map(e=>({role:e.getAttribute("data-message-author-role"),id:e.getAttribute("data-message-id"),text:text(e)}));
 const lastNode=nodes.at(-1);
 const turnContainer=lastNode?.closest("[data-testid^='conversation-turn-']");
 const knownTurns=turns.every(t=>["user","assistant"].includes(t.role)&&typeof t.id==="string"&&t.id.length>0)&&new Set(turns.map(t=>t.id)).size===turns.length;
 // A user message can have a copy action too. Only an identified nonempty
 // assistant turn with a prior user turn can supply completion evidence.
 const completion=knownTurns&&lastNode?.getAttribute("data-message-author-role")==="assistant"&&!!text(lastNode).trim()&&turns.slice(0,-1).some(t=>t.role==="user")&&!!turnContainer&&Array.from(turnContainer.querySelectorAll("button[data-testid='copy-turn-action-button'],button[data-testid='good-response-turn-action-button']")).some(visible);
 const alerts=all("[role='alert'],[data-testid='error-message']").filter(e=>!e.closest("[data-message-author-role],#prompt-textarea")).map(e=>text(e).trim());
 const usage=alerts.some(t=>/^(?:you(?:'|’)ve (?:reached|hit) (?:your |the )?(?:usage|message|rate|(?:free|plus|pro|go) plan) limit|too many requests|usage limit (?:reached|exceeded)|rate limit (?:reached|exceeded))/i.test(t));
 const full=alerts.some(t=>/^(?:this conversation (?:has reached|is at) (?:its |the )?(?:maximum|limit)|you(?:'|’)ve reached the maximum length for this conversation)/i.test(t));
 const route=env.pathname, ordinary=/^\/c\/[^/]+\/?$/.test(route), scoped=/^\/g\/g-[A-Za-z0-9_-]+\/c\/[A-Za-z0-9_-]+\/?$/.test(route);
 const supported=route==="/"||ordinary||scoped;
 const params=new URLSearchParams(env.search||"");
 const temporary=params.getAll("temporary-chat");
 // Never roll a scoped conversation into an unrelated ordinary chat, or
 // discard an ambiguous Temporary Chat setting. Existing scoped chats
 // may continue only with the same strict composer and turn evidence.
 const navigationAllowed=(route==="/"||ordinary)&&(temporary.length===0||temporary.length===1&&temporary[0]==="true");
 const navigationTarget=navigationAllowed?(temporary.length?"/?temporary-chat=true":"/"):null;
 const login=all("a[href*='/auth/login'],button[data-testid='login-button']").length>0;
 const attachments=local("[data-testid*='attachment'],[data-testid*='file-preview'],[data-testid*='upload-progress'],[aria-label*='remove attachment' i],[aria-label*='remove file' i],[data-attachment-id]").some(attachmentEvidence);
 const pageProblem=login?"login":target.problem;
 return {supported,authenticated:editorOk&&!login,online:env.online===true,pageId:env.pageId,documentId:env.documentId,conversationKey:ordinary||scoped?route.replace(/\/$/,""):null,composerKey:editorOk?env.identity(editable):null,
  pageProblem,navigationAllowed,navigationTarget,
  composerKnown:editorOk,pageLoaded:document.readyState==="complete"&&!!document.querySelector("main"),
  turnsKnown:!!document.querySelector("main")&&knownTurns&&(turns.length>0||route==="/"&&editorOk),turns,blankRoute:route==="/",
  generating:stop.length>0?true:editorOk&&stop.length===0&&completion?false:editorOk&&route==="/"&&turns.length===0?false:undefined,
  completionMarker:completion,draftText:editorOk?readComposerDraft(editable):null,
  sendEnabled:send.length===1&&!send[0].disabled&&send[0].getAttribute("aria-disabled")!=="true",
  attachment:editorOk?attachments:undefined,manualInteraction:env.manualInteraction===true,
  usageLimited:usage,contextFull:full,error:alerts.some(t=>/^(?:something went wrong|network error|failed to send)/i.test(t)),
  // Unknown banners, unconfirmed service restoration and generic errors do not
  // authorize retries. Explicit recovery evidence is a separate future adapter.
  serviceAvailable:false,submitRejected:false,navigationRejected:false,guardToken:env.guardToken};
}
if(typeof module!=="undefined")module.exports={classifyPage,readPage,findComposerTargets,readComposerDraft,attachmentEvidence,composerInteraction};
