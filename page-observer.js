"use strict";
// A single user prompt can produce several consecutive assistant messages.
 // The next user must immediately follow the captured final assistant, with
 // no intervening user between the captured baseline user and assistant.
function submissionCandidate(turns,userId,assistantId){
 if(userId==null&&assistantId==null)return turns[0]||null;
 if(!userId||!assistantId)return null;
 const u=turns.findIndex(t=>t.role==="user"&&t.id===userId);
 const a=turns.findIndex(t=>t.role==="assistant"&&t.id===assistantId);
 if(u<0||a<=u||!turns.slice(u+1,a+1).every(t=>t.role==="assistant"))return null;
 return turns[a+1]?.role==="user"?turns[a+1]:null;
}
// Compare rendered message text, not the actual editable draft. Rendering
// can normalize line endings and outer whitespace; interior text must match.
function renderedPromptMatches(text,prompt){
 const normalize=s=>s.replace(/\r\n?/g,"\n").trim();
 return typeof text==="string"&&typeof prompt==="string"&&!!normalize(prompt)&&normalize(text)===normalize(prompt);
}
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
 // Initial acceptance still requires the exact adjacent baseline. Once
 // acceptance has already been observed, the adapter can pin that user
 // identity in the same document, even if older history is virtualized.
 // Never infer this pin merely from matching text.
 const pinned=known&&typeof operation.confirmedUserId==="string"&&!!operation.confirmedUserId&&
  typeof operation.documentId==="string"&&!!operation.documentId&&operation.documentId===raw.documentId&&
  operation.pageId===raw.pageId&&user?.id===operation.confirmedUserId;
 let candidate=pinned?user:known&&operation.baselineKnown===true?submissionCandidate(turns,operation.baselineUserId,operation.baselineAssistantId):null;
 // A local Send attempt already has a before-click snapshot. Older DOM
 // turns can disappear or additional assistant blocks can be inserted.
 // Confirm the single new, exact user message using that snapshot and
 // positive response evidence instead of requiring historical adjacency.
 const baseline=operation.submissionBaseline;
 if(!pinned&&candidate?.id!==user?.id&&known&&user&&operation.submitted===true&&
    operation.baselineKnown===true&&operation.documentId===raw.documentId&&
    typeof raw.documentId==="string"&&operation.pageId===raw.pageId&&
    Array.isArray(baseline)&&raw.draftText===""&&!raw.manualInteraction&&
    typeof user.id==="string"&&!user.id.startsWith("local-turn:")&&
    renderedPromptMatches(user.text,expected)){
  const oldIds=new Set(baseline.map(t=>t.id));
  const newUsers=turns.filter(t=>t.role==="user"&&!oldIds.has(t.id));
  const userIndex=turns.findIndex(t=>t.id===user.id);
  const newAnswer=turns.slice(userIndex+1).some(t=>t.role==="assistant"&&!oldIds.has(t.id)&&t.text.trim());
  if(newUsers.length===1&&newUsers[0].id===user.id&&(raw.generating===true||newAnswer))candidate=user;
 }
 const matching=known&&operation.submitted===true&&!!user&&candidate?.role==="user"&&candidate.id===user.id&&user.id!==operation.baselineUserId&&renderedPromptMatches(user.text,expected)&&operation.pageId===raw.pageId;
 const accepted=matching&&raw.draftText==="";
 // Distinguish actual send failures from observation failures without
 // exposing conversation text, prompts, URLs or message identifiers.
 const submissionProblem=accepted?null:!operation.submitted?"attempt-unobserved":
  !known?"turns-unavailable":operation.pageId!==raw.pageId?"page-changed":
  !operation.baselineKnown?"baseline-unavailable":!candidate?
   ((user?.id||null)===(operation.baselineUserId||null)?"no-new-user":"baseline-changed"):
  candidate.role!=="user"||candidate.id!==user?.id?"intervening-turn":
  !renderedPromptMatches(user.text,expected)?"text-mismatch":raw.draftText!==""?"composer-not-empty":"unconfirmed";
 // Deliberately do not infer a failed send from an empty composer, a generic
 // network notice, or elapsed time. Need a scoped rejection of this submission.
 const failure=known&&operation.submitted===true&&operation.baselineKnown===true&&owned&&raw.submitRejected===true&&raw.pageId===operation.pageId&&((user?.id||null)===(operation.baselineUserId||null))&&busy===false;
 const ready=supported&&authenticated&&online&&raw.pageLoaded===true&&raw.composerKnown===true&&known&&!raw.error&&raw.usageLimited===false;
 return {online,supported,authenticated,pageId:raw.pageId,conversationKey:raw.conversationKey,composerKey:raw.composerKey,
  ready,readyKey:blank?"blank":finished?last.id:null,busy,blank,responseComplete:!!finished,
  pageProblem:raw.pageProblem,navigationAllowed:raw.navigationAllowed,readinessProblem:raw.error?"service-error":raw.readinessProblem,
  draft:typeof raw.draftText==="string"&&raw.draftText.length>0,ownedDraft:owned,exactPrompt:exact,sendReady:raw.sendEnabled===true,
  accepted:!!accepted,submissionProblem,definiteSendFailure:!!failure,sameUnsentDraft:!!failure,newTurn:known&&operation.baselineKnown===true&&((user?.id||null)!==(operation.baselineUserId||null)),
  attachment:raw.attachment!==false,manualInteraction:raw.manualInteraction===true,contextFull:raw.contextFull===true,usageLimited:raw.usageLimited===true,
  serviceAvailable:raw.serviceAvailable===true&&raw.usageLimited===false, recoveryFailed:raw.navigationRejected===true,
  // Adapter uses monotonic guard revision derived from relevant DOM changes.
  guardToken:typeof raw.guardToken==="string"?raw.guardToken:"",
  latestUserId:user?.id||null,latestAssistantId:assistant?.id||null};
}
// The observer and final DOM effects must agree on the exact target.
const composerSendSelectors=["button[data-testid='send-button']","button[data-testid='composer-send-button']","button[aria-label='Send prompt' i]","button[aria-label='Send message' i]","button[aria-label='Send' i]","button#composer-submit-button[aria-label^='Send' i]"];
const composerStopSelectors=["button[data-testid='stop-button']","button[data-testid='stop-generating-button']","button[aria-label*='stop generating' i]","button[aria-label*='stop streaming' i]","button[aria-label='Stop response' i]","#composer-submit-button[aria-label='Stop' i]"];
function composerVisible(e){return !!e&&e.isConnected&&e.getClientRects().length>0&&!e.closest("[hidden],[aria-hidden='true']")}
// A layout rectangle alone is not proof that an interactive control is
// visible. Inactive composers can remain mounted with CSS visibility or
// opacity hiding them. Do not confuse offscreen (scrolled) with hidden.
function composerInteractiveVisible(e){
 if(!composerVisible(e)||e.closest("[inert]"))return false;
 const view=e.ownerDocument?.defaultView;
 if(typeof view?.getComputedStyle!=="function")return true;
 for(let p=e;p;p=p.parentElement){
  const style=view.getComputedStyle(p);
  if(style.display==="none"||style.visibility==="hidden"||style.visibility==="collapse"||style.opacity==="0"||style.contentVisibility==="hidden")return false;
 }
 return true;
}
function composerNodes(root,selectors){
 return [...new Set(selectors.flatMap(s=>Array.from(root.querySelectorAll(s)).filter(composerVisible)))];
}
function findComposerTargets(document){
 const outsideHistory=e=>!e.closest("[data-message-author-role],[data-conversation-role],[data-testid^='conversation-turn-'],article[data-turn],nav,aside,[role='dialog'],[aria-modal='true']");
 const isEditor=e=>!!e&&!e.disabled&&!e.readOnly&&(e.tagName==="TEXTAREA"||e.isContentEditable===true);
 const usable=e=>composerInteractiveVisible(e)&&outsideHistory(e);
 const primary=composerNodes(document,["#prompt-textarea","#prompt-textarea textarea","#prompt-textarea [contenteditable='true']","#mobile-composer-prompt","textarea[name='prompt-textarea']"]).filter(e=>usable(e)&&isEditor(e));
 const scope=e=>e.closest("[data-type='unified-composer']")||e.closest("[data-chatgpt-composer]")||e.closest("form");
 const sendIn=e=>composerNodes(e,composerSendSelectors).filter(usable);
 const result=(editor,composer,buttons=sendIn(composer))=>({editor,composer,send:buttons,button:buttons.length===1?buttons[0]:null,problem:null});
 if(primary.length>1)return {problem:"editor-ambiguous"};
 if(primary.length===1){
  const editor=primary[0],preferred=scope(editor);
  // The editor is the anchor, not the website's choice of wrapper tag.
  // Search outward for its associated chat controls; never select an
  // ambiguous Send or a control in history, sidebar or dialog.
  if(preferred){
   const buttons=sendIn(preferred);
   if(buttons.length)return result(editor,preferred,buttons);
  }
  let idleScope=null;
  for(let parent=editor.parentElement;parent;parent=parent.parentElement){
   const buttons=sendIn(parent);
   if(buttons.length)return result(editor,parent,buttons);
   if(!idleScope&&composerNodes(parent,[...composerStopSelectors,...idleComposerSelectors]).filter(usable).length===1)idleScope=parent;
   if(parent.tagName==="BODY"||parent.tagName==="HTML")break;
  }
  // A blank editor may show Voice instead of Send until text is inserted.
  // The subsequent Send lookup will resolve the newly available control.
  return result(editor,idleScope||preferred||editor.parentElement||editor,[]);
 }
 // Less specific editor selectors still need a genuine chat association.
 const candidates=composerNodes(document,[
  "form .ProseMirror[contenteditable='true']","form [contenteditable='true'][role='textbox']",
  "[data-type='unified-composer'] [contenteditable='true']","[data-type='unified-composer'] textarea",
  "[data-chatgpt-composer] [contenteditable='true']","[data-chatgpt-composer] textarea"
 ]).filter(e=>usable(e)&&isEditor(e));
 const scoped=candidates.map(editor=>({editor,composer:scope(editor)})).filter(({editor,composer})=>{
  if(!composer)return false;
  if(editor.closest("[data-type='unified-composer']")||editor.closest("[data-chatgpt-composer]"))return true;
  return composerNodes(composer,[...composerSendSelectors,...composerStopSelectors]).some(usable);
 });
 if(scoped.length>1)return {problem:"editor-ambiguous"};
 if(scoped.length===1)return result(scoped[0].editor,scoped[0].composer);
 return {problem:candidates.length?"composer-unrecognized":"editor-missing"};
}
// Rich-text editors can expose an empty paragraph or invisible caret marker
// as rendered text. Preserve any actual text exactly; only collapse an
// otherwise empty editor with no embedded objects or noneditable content.
function composerInteraction(document,event){
 const {editor,composer,send=[]}=findComposerTargets(document);
 const path=event.composedPath();
 if(!editor||!composer)return ["beforeinput","paste","drop"].includes(event.type);
 // A broad common ancestor is not itself an input surface.
 if(["MAIN","BODY","HTML"].includes(composer.tagName))return path.includes(editor)||send.some(button=>path.includes(button));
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
 if(node.getAttribute("data-attachment-id")!==null||/remove (?:attachment|file)/i.test(label)||/file-preview|upload-progress|attachment-(?:card|preview|item|chip)/i.test(id))return true;
 // An add-file button is a permanent composer control, not a selected file.
 // Never ignore an attachment preview, remove control, or unknown container.
 const button=node.tagName==="BUTTON"||node.getAttribute("role")==="button";
 if(button&&(/^(?:attachment-button|attachments-button|attachment-picker|attachment-picker-button|add-attachment|add-attachment-button|composer-attachment-button|composer-attachments-button)$/i.test(id)||
  /^(?:add attachments?|attach files?|add files?|add photos and files|upload files?)$/i.test(label))){
  return Array.from(node.querySelectorAll("[data-attachment-id],[data-testid*='file-preview'],[data-testid*='upload-progress'],[aria-label*='remove attachment' i],[aria-label*='remove file' i]")).some(composerVisible);
 }
 return true;
}
// ChatGPT has used several different wrappers for conversation turns.
// Preserve DOM order. Missing or duplicate website IDs get document-local
// DOM identities, not invented server IDs. They cannot survive a reload.
function readConversationTurns(document,identity){
 const selectors=[
  "main [data-message-author-role]",
  "main [data-conversation-role='user'],main [data-conversation-role='assistant']",
  "main article[data-turn='user'],main article[data-turn='assistant'],main section[data-turn='user'],main section[data-turn='assistant']",
  "main [data-chatgpt-search-unit-key$=':user'],main [data-chatgpt-search-unit-key$=':assistant']"
 ];
 // One combined query preserves document order even with mixed layouts.
 const combined=Array.from(document.querySelectorAll(selectors.join(","))).filter(composerVisible);
 // Keep compatibility with minimal synthetic DOM adapters.
 const found=combined.length?combined:composerNodes(document,selectors);
 if(!found.length&&typeof document.querySelector==="function"&&!document.querySelector("main")){
  found.push(...composerNodes(document,["[data-message-author-role]","[data-conversation-role='user'],[data-conversation-role='assistant']"]));
 }
 const role=e=>{
  const direct=e.getAttribute("data-message-author-role")||e.getAttribute("data-conversation-role")||e.getAttribute("data-turn");
  const key=e.getAttribute("data-chatgpt-search-unit-key")||"";
  return direct||(/:(user|assistant)$/.exec(key)?.[1]||null);
 };
 // Tool/system/internal messages can appear between visible conversation
 // turns. They are not user submissions or completed assistant replies.
 // Exclude role-bearing nodes inside the actual editor or a modal. A
 // quoted preview or draft must never become transcript evidence.
 const messages=found.filter(e=>["user","assistant"].includes(role(e))&&
  !e.closest("#prompt-textarea,[contenteditable='true'],nav,aside,[role='dialog'],[aria-modal='true']"));
 const set=new Set(messages);
 const roots=messages.filter(e=>{
  for(let p=e.parentElement;p;p=p.parentElement)if(set.has(p)&&role(p)===role(e))return false;
  return true;
 });
 const entries=roots.map(root=>{
  const r=role(root);
  const body=Array.from(root.querySelectorAll("[data-message-author-role],[data-conversation-role]")).find(e=>composerVisible(e)&&role(e)===r)||root;
  const container=body.closest("[data-testid^='conversation-turn-']")||body.closest("article[data-turn]")||body.closest("section[data-turn]")||root;
  const id=body.getAttribute("data-message-id")||root.getAttribute("data-message-id")||body.closest("[data-message-id]")?.getAttribute("data-message-id")||container.getAttribute("data-message-id")||root.getAttribute("data-turn-id")||container.getAttribute("data-turn-id");
  // Prefer semantic message content to a presentation-only whitespace
  // class. The latter can also appear on labels or individual fragments.
  const content=r==="user"?["[data-message-content]",".whitespace-pre-wrap",".user-message-bubble"]
   .map(s=>Array.from(body.querySelectorAll(s)).filter(composerVisible)).find(nodes=>nodes.length===1)?.[0]||body:body;
  return {role:r,id,text:content.innerText??content.textContent??"",container,root};
 });
 // Mixed role selectors can find sibling wrappers for a single message.
 // Coalesce only identical role, explicit website ID and rendered text
 // within the very same physical turn container. Distinct containers or
 // conflicting content remain separate, even if the website repeats IDs.
 const canonical=[],seenByContainer=new Map();
 for(const e of entries){
  if(e.id&&e.container&&e.container!==e.root){
   let seen=seenByContainer.get(e.container);
   if(!seen){seen=new Set();seenByContainer.set(e.container,seen)}
   const key=JSON.stringify([e.role,e.id,e.text]);
   if(seen.has(key))continue;
   seen.add(key);
  }
  canonical.push(e);
 }
 const counts=new Map();
 for(const e of canonical)if(e.id)counts.set(e.id,(counts.get(e.id)||0)+1);
 return canonical.map(({root,...e})=>{
  if((!e.id||counts.get(e.id)>1)&&typeof identity==="function"){
   const local=identity(root);
   if(typeof local==="string"&&local)e.id="local-turn:"+local;
  }
  return e;
 });
}
// An idle composer control is independent of optional response feedback UI.
const idleComposerSelectors=["button[data-testid='composer-speech-button']","button[data-testid='voice-mode-button']","button[aria-label='Start voice mode' i]","button[aria-label='Start voice' i]"];
function createCompletionTracker(clock=Date.now){
 let prior=null;
 return (key)=>{
  if(!key){prior=null;return false}
  const now=clock();
  if(!Number.isFinite(now)){prior=null;return false}
  if(!prior||prior.key!==key||now<prior.at||now-prior.at>5000)prior={key,since:now,at:now};
  else prior.at=now;
  return now-prior.since>=3000;
 };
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
 const stop=composerNodes(document,composerStopSelectors).filter(e=>composerInteractiveVisible(e)&&!e.closest("nav,aside,[role='dialog'],[aria-modal='true']"));
 const streaming=all(".result-streaming,[data-is-streaming='true'],[data-streaming='true'],[data-message-author-role='assistant'][aria-busy='true']").filter(composerInteractiveVisible);
 const observedTurns=readConversationTurns(document,env.identity);
 const turns=observedTurns.map(({role,id,text})=>({role,id,text}));
 const last=observedTurns.at(-1);
 const knownTurns=turns.every(t=>["user","assistant"].includes(t.role)&&typeof t.id==="string"&&t.id.length>0)&&new Set(turns.map(t=>t.id)).size===turns.length;
 const completionControls="button[data-testid='copy-turn-action-button'],button[data-testid='good-response-turn-action-button'],button[data-testid='bad-response-turn-action-button'],button[data-testid='regenerate-button'],button[aria-label='Copy response' i],button[aria-label='Good response' i],button[aria-label='Bad response' i],button[aria-label='Read aloud' i]";
 const hasAnswer=!!(knownTurns&&last?.role==="assistant"&&last.text.trim()&&turns.slice(0,-1).some(t=>t.role==="user"));
 const marker=hasAnswer&&!!last.container&&Array.from(last.container.querySelectorAll(completionControls)).some(composerInteractiveVisible);
 const main=!!document.querySelector("main"),loaded=document.readyState!=="loading"&&(main||editorOk);
 // Some layouts indicate work on the composer or the latest turn
 // rather than exposing a conventional Stop button. A positive busy
 // attribute must override all completion evidence.
 const explicitBusy=[composer,editable,last?.container].some(e=>e?.getAttribute?.("aria-busy")==="true");
 const generating=stop.length>0||streaming.length>0||explicitBusy;
 // Send (even disabled for an empty draft) or an idle voice control is
 // positive composer-mode evidence. Require unchanged answer text and
 // identity for three seconds, and reset on any active-generation signal.
 const alerts=all("[role='alert'],[data-testid='error-message']").filter(e=>!e.closest("[data-message-author-role],#prompt-textarea")).map(e=>text(e).trim());
 // Only an explicit non-delivery statement inside the composer can be a
 // candidate. Generic errors (including "Failed to send"), stale notices,
 // and conversation text are not positive rejection evidence.
 // Correlation with a specific attempted submission belongs to page-actions.
 const sendRejectionKeys=local("[role='alert'],[data-testid='error-message']")
  .filter(e=>!e.closest("[data-message-author-role],#prompt-textarea,[contenteditable='true']")&&composerInteractiveVisible(e))
  .filter(e=>/^(?:your message was not sent|message was not sent)[.!]?$/i.test(text(e).trim()))
  .map(e=>env.identity(e)).filter(k=>typeof k==="string"&&k);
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
 const attachments=local("[data-testid*='attachment'],[data-testid*='file-preview'],[data-testid*='upload-progress'],[aria-label*='remove attachment' i],[aria-label*='remove file' i],[data-attachment-id]").filter(e=>!e.closest("[data-message-author-role],[data-conversation-role],[data-testid^='conversation-turn-'],nav,aside,[role='dialog']")).some(attachmentEvidence);
 const pageProblem=login?"login":target.problem;
 const error=alerts.some(t=>/^(?:something went wrong|network error|failed to send)/i.test(t));
 const composerKey=editorOk?env.identity(editable):null;
 const idleControl=send.length===1||!!composer&&composerNodes(composer,idleComposerSelectors).filter(composerInteractiveVisible).length===1;
 // The live adapter always supplies the tracker. Settle even when feedback
 // controls are already rendered; they may appear before streaming ends.
 // Reset on any interruption, editor replacement or answer/user change.
 const eligible=loaded&&editorOk&&hasAnswer&&!generating&&(marker||idleControl)&&
  supported&&!login&&env.online===true&&env.manualInteraction!==true&&!attachments&&!usage&&!error;
 const track=typeof env.completionTracker==="function"?env.completionTracker:null;
 const latestUser=turns.findLast(t=>t.role==="user");
 const stable=track?track(eligible?JSON.stringify([env.pageId,composerKey,latestUser?.id,last.id,last.text]):null):false;
 const completion=!!(eligible&&(track?stable:marker));
 const readinessProblem=!loaded?"page-loading":generating?"generating":!knownTurns?"turn-identity":!turns.length&&env.pathname!=="/"?"turns-missing":turns.length&&last?.role!=="assistant"?"awaiting-assistant":turns.length&&!completion?(eligible?"completion-settling":"completion-marker"):null;
 return {supported,authenticated:editorOk&&!login,online:env.online===true,pageId:env.pageId,documentId:env.documentId,conversationKey:ordinary||scoped?route.replace(/\/$/,""):null,composerKey,
  pageProblem,navigationAllowed,navigationTarget,
  composerKnown:editorOk,pageLoaded:loaded,readinessProblem,
  turnsKnown:(main||editorOk)&&knownTurns&&(turns.length>0||route==="/"&&editorOk),turns,blankRoute:route==="/",
  generating:generating?true:editorOk&&completion?false:editorOk&&route==="/"&&turns.length===0?false:undefined,
  completionMarker:completion,draftText:editorOk?readComposerDraft(editable):null,
  sendEnabled:send.length===1&&!send[0].disabled&&send[0].getAttribute("aria-disabled")!=="true",
  attachment:editorOk?attachments:undefined,manualInteraction:env.manualInteraction===true,
  usageLimited:usage,contextFull:full,error,
  // Unknown banners, unconfirmed service restoration and generic errors do not
  // authorize retries. Explicit recovery evidence is a separate future adapter.
  serviceAvailable:false,submitRejected:false,navigationRejected:false,sendRejectionKeys,guardToken:env.guardToken};
}
if(typeof module!=="undefined")module.exports={classifyPage,readPage,findComposerTargets,readComposerDraft,attachmentEvidence,composerInteraction,readConversationTurns,createCompletionTracker,submissionCandidate,renderedPromptMatches};
