"use strict";
const {createPageActions,createInputScope}=require("../page-actions.js");
const {classifyPage}=require("../page-observer.js");
function tests(createPageActions,classify){
 const results=[],check=(n,v)=>{if(!v)throw Error(n);results.push(n)};
 const settings={startingPrompt:"start\nline",repeatingPrompt:"next",replaceDraft:false};
 const idle={...settings,phase:"idle",expectedKind:null},prep={...settings,phase:"prepare",expectedKind:"start",operationPage:"home"};
 function fixture(){
  let raw={supported:true,authenticated:true,online:true,pageId:"home",documentId:"doc",composerKey:"e",composerKnown:true,pageLoaded:true,turnsKnown:true,turns:[],blankRoute:true,generating:false,completionMarker:false,draftText:"",sendEnabled:false,attachment:false,usageLimited:false};
  const calls=[];let fail=false,uncertain=false;
  const effects={insert(p){calls.push("insert");if(fail)return false;raw.draftText=p;raw.sendEnabled=true;return true},send(){calls.push("send");if(uncertain)throw Error("ambiguous");return !fail},navigate(){calls.push("navigate");return !fail}};
  const a=createPageActions({read:()=>JSON.parse(JSON.stringify(raw)),classify,effects});
  const run=(action,prior,next=prior)=>a.execute(action,{prior,next,settings:prior,before:a.observe(prior)});
  return {a,calls,run,change:x=>Object.assign(raw,x),fail:()=>fail=true,uncertain:()=>uncertain=true};
 }
 let f=fixture();check("blank starter inserted",f.run("insert-start",idle,prep));check("inserted prompt exact and owned",f.a.observe(prep).ownedDraft);check("insert does not send",f.calls.join(",")==="insert");
 check("verified send attempted",f.run("send-start",prep));check("click not confirmation",!f.a.observe({...prep,phase:"verify"}).accepted);
 f.change({draftText:"",turns:[{role:"user",id:"u",text:settings.startingPrompt}],sendEnabled:false});
 check("new matching user confirms submission",f.a.observe({...prep,phase:"verify"}).accepted);
 f.change({pageId:"c1",blankRoute:false});
 check("same-document starter redirect confirms submission",f.a.observe({...prep,phase:"verify"}).accepted);
 f.change({documentId:"other"});check("unrelated document redirect not accepted",!f.a.observe({...prep,phase:"verify"}).accepted);
 f=fixture();f.change({draftText:settings.startingPrompt,sendEnabled:true});check("manual identical draft not sent",!f.run("send-start",prep));check("manual draft not replaced by default",!f.run("insert-start",idle,prep));
 check("explicit replacement allows insertion",f.run("insert-start",{...idle,replaceDraft:true},prep));
 f=fixture();const before=f.a.observe(idle);f.change({usageLimited:true});check("changed observation blocks action",!f.a.execute("insert-start",{before,prior:idle,next:prep,settings}));check("usage limit blocks navigation",!f.run("new-chat",idle));
 f=fixture();f.change({attachment:true});check("attachment blocks insertion",!f.run("insert-start",idle,prep));check("attachment blocks navigation",!f.run("new-chat",idle));
 f=fixture();f.change({generating:true});check("active generation blocks insertion",!f.run("insert-start",idle,prep));
 f=fixture();f.run("insert-start",idle,prep);f.change({sendEnabled:false});check("disabled send not clicked",!f.run("send-start",prep));
 f=fixture();f.run("insert-start",idle,prep);f.change({composerKey:"e2"});check("changed editor not sent",!f.run("send-start",prep));
 f=fixture();f.run("insert-start",idle,prep);f.change({draftText:"partial"});check("partial prompt not sent",!f.run("send-start",prep));
 f=fixture();f.run("insert-start",idle,prep);check("retry requires rejection",!f.run("retry-send",prep));
 f=fixture();f.fail();check("provably unapplied insertion returns false",!f.run("insert-start",idle,prep));check("failed insertion does not claim draft",!f.a.observe(prep).ownedDraft);
 f=fixture();f.run("insert-start",idle,prep);f.uncertain();let threw=false;try{f.run("send-start",prep)}catch{threw=true}check("ambiguous click propagates",threw);
 f.change({draftText:"",turns:[{role:"user",id:"u",text:settings.startingPrompt}]});check("ambiguous click can later be verified",f.a.observe({...prep,phase:"verify"}).accepted);
 f=fixture();f.change({generating:true});check("navigation never discards active generation",!f.run("new-chat",idle)&&f.calls.length===0);
 f=fixture();f.change({generating:undefined});check("unknown generation blocks navigation",!f.run("new-chat",idle)&&f.calls.length===0);
 f=fixture();check("safe navigation attempts once",f.run("new-chat",idle)&&f.calls.join(",")==="navigate");
 f=fixture();f.change({turns:[{role:"user",id:"old",text:"old"},{role:"assistant",id:"old-a",text:"done"}],blankRoute:false,completionMarker:true});
 const repeat={...settings,phase:"prepare",expectedKind:"repeat",operationPage:"home"};
 check("old conversation inserts repeat",f.run("insert-repeat",idle,repeat));check("old response not new progress",!f.a.observe({...repeat,phase:"response"}).responseComplete);
 const first=fixture(),second=fixture();
 check("replacement adapter cannot reuse guard token",first.a.observe(idle).guardToken!==second.a.observe(idle).guardToken);
 const scope=createInputScope(),editor={},other={};
 const event=(target,type="beforeinput",isTrusted=true)=>({type,isTrusted,composedPath:()=>[target]});
 check("ordinary trusted input not suppressed",!scope.owns(event(editor)));
 scope.run(editor,()=>{
  check("only scoped native editor input suppressed",scope.owns(event(editor)));
  check("other editor input not suppressed",!scope.owns(event(other)));
  check("keydown never suppressed",!scope.owns(event(editor,"keydown")));
 });
 check("scope released after success",!scope.owns(event(editor)));
 try{scope.run(editor,()=>{throw Error("edit failed")})}catch{}
 check("scope released after exception",!scope.owns(event(editor)));
 return results;
}
console.log(`${tests(createPageActions,classifyPage).length} page action checks passed`);
