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
function readPage(document,env){
 const q=s=>Array.from(document.querySelectorAll(s));
 const visible=e=>!!e&&e.isConnected&&e.getClientRects().length>0&&!e.closest("[hidden],[aria-hidden='true']");
 const all=s=>q(s).filter(visible);
 const text=e=>e?.innerText??e?.textContent??"";
 const editors=all("#prompt-textarea"),editable=editors.length===1?editors[0]:null;
 const composer=editable?.closest("form")||editable?.closest("[data-type='unified-composer']");
 const editorOk=!!editable&&!!composer&&(editable.isContentEditable||editable.tagName==="TEXTAREA");
 const local=s=>composer?Array.from(composer.querySelectorAll(s)).filter(visible):[];
 const send=local("button[data-testid='send-button']");
 // A visible stop control anywhere on the page is positive evidence of
 // generation. A composer replacement must not conceal that evidence.
 const stop=all("button[data-testid='stop-button']");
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
 const attachments=local("[data-testid*='attachment'],[data-testid*='file-preview'],[data-testid*='upload-progress']").length>0;
 const pageProblem=login?"login":editors.length===0?"editor-missing":editors.length!==1?"editor-ambiguous":!editorOk?"composer-unrecognized":null;
 return {supported,authenticated:editorOk&&!login,online:env.online===true,pageId:env.pageId,documentId:env.documentId,conversationKey:ordinary||scoped?route.replace(/\/$/,""):null,composerKey:editorOk?env.identity(editable):null,
  pageProblem,navigationAllowed,navigationTarget,
  composerKnown:editorOk,pageLoaded:document.readyState==="complete"&&!!document.querySelector("main"),
  turnsKnown:!!document.querySelector("main")&&knownTurns&&(turns.length>0||route==="/"&&editorOk),turns,blankRoute:route==="/",
  generating:stop.length>0?true:editorOk&&stop.length===0&&completion?false:editorOk&&route==="/"&&turns.length===0?false:undefined,
  completionMarker:completion,draftText:editorOk?(editable.tagName==="TEXTAREA"?editable.value:text(editable)):null,
  sendEnabled:send.length===1&&!send[0].disabled&&send[0].getAttribute("aria-disabled")!=="true",
  attachment:editorOk?attachments:undefined,manualInteraction:env.manualInteraction===true,
  usageLimited:usage,contextFull:full,error:alerts.some(t=>/^(?:something went wrong|network error|failed to send)/i.test(t)),
  // Unknown banners, unconfirmed service restoration and generic errors do not
  // authorize retries. Explicit recovery evidence is a separate future adapter.
  serviceAvailable:false,submitRejected:false,navigationRejected:false,guardToken:env.guardToken};
}
if(typeof module!=="undefined")module.exports={classifyPage,readPage};
