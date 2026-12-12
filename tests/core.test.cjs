"use strict";
const {decide}=require("../core.js");
function runTests(decide) {
  const s={enabled:true,phase:"idle",startingPrompt:"Start",repeatingPrompt:"Continue",replaceDraft:false};
  const o={online:true,supported:true,authenticated:true,ready:true,blank:true,pageId:"a"};
  const T=1200000, results=[];
  function check(name, condition){if(!condition) throw new Error(name);results.push(name);}
  const d=(st={},ob={},n=0)=>decide({...s,...st},{...o,...ob},n);
  check("blank sends starter",d().action==="send-start");
  check("old completed chat sends repeat",d({}, {blank:false,responseComplete:true}).action==="send-repeat");
  check("busy waits",d({}, {busy:true}).action==="wait");
  check("disabled waits",d({enabled:false}).action==="wait");
  check("offline waits",d({}, {online:false}).action==="wait");
  check("unknown draft protected",d({}, {draft:true}).action==="wait");
  check("opt-in draft replacement",d({replaceDraft:true},{draft:true}).action==="send-start");
  check("attachment protected",d({replaceDraft:true},{attachment:true}).action==="wait");
  check("usage limit overrides full chat",d({}, {usageLimited:true,contextFull:true}).state.serviceHold===true);
  check("usage hold persists across reload",d({serviceHold:true},{pageId:"b"}).action==="wait");
  check("usage recovery requires cooldown",d({serviceHold:true},{serviceAvailable:true}).state.retryAt===60000);
  check("cooldown prevents sending",d({retryAt:60000},{},1000).action==="wait");
  check("full chat recovers",d({}, {contextFull:true}).action==="new-chat");
  check("manual stop overrides recovery",d({enabled:false,phase:"recover"},{},T).action==="wait");
  check("verify does not duplicate",d({phase:"verify",deadline:T},{},100).action==="wait");
  check("acceptance starts response deadline",d({phase:"verify",deadline:T},{accepted:true},100).state.deadline===T+100);
  check("one definite retry",d({phase:"verify",attempts:1,deadline:T},{definiteSendFailure:true,sameUnsentDraft:true}).action==="retry-send");
  check("new turn prohibits retry",d({phase:"verify",attempts:1,deadline:T},{definiteSendFailure:true,sameUnsentDraft:true,newTurn:true}).action==="wait");
  check("second failure recovers",d({phase:"verify",attempts:2,deadline:T},{definiteSendFailure:true,sameUnsentDraft:true}).action==="new-chat");
  check("uncertain send recovers after deadline",d({phase:"verify",deadline:T},{},T).action==="new-chat");
  check("response timeout recovers",d({phase:"response",deadline:T},{busy:true},T).action==="new-chat");
  check("completion precedes deadline",d({phase:"response",deadline:T},{responseComplete:true},T).state.phase==="idle");
  check("recovery waits twenty minutes",d({phase:"recover",retryAt:T,recoveryPage:"a"},{},T-1).action==="wait");
  check("recovery retries after twenty minutes",d({phase:"recover",retryAt:T,recoveryPage:"a"},{},T).action==="new-chat");
  check("new chat requires distinct page",d({phase:"recover",recoveryPage:"a"},{pageId:"b"}).state.phase==="idle");
  check("missing prompt waits",d({repeatingPrompt:""}).action==="wait");
  return results;
}
const results=runTests(decide); console.log(`${results.length} tests passed`);
