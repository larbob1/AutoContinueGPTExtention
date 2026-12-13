"use strict";
const fs=require("node:fs");
const path=require("node:path");
async function tests(transportSource,supervisorSource){
 const R=[],check=(name,ok)=>{if(!ok)throw Error(name);R.push(name)};
 // Model Firefox's native receiver check instead of permissive Node timers.
 let calls=0,clears=0,callback;
 function set(fn){if(this!==undefined)throw TypeError("Illegal timer receiver");calls++;callback=fn;return calls}
 function clear(){if(this!==undefined)throw TypeError("Illegal timer receiver");clears++}
 const build=src=>{const m={exports:{}};new Function("module","setTimeout","clearTimeout",src)(m,set,clear);return m.exports};
 const {createStateTransport}=build(transportSource),{withDeadline}=build(supervisorSource);
 const record={enabled:false,revision:0,settings:{startingPrompt:"",repeatingPrompt:"next",replaceDraft:false}};
 const client=createStateTransport({send:async()=>({ok:true,value:record})});
 check("default transport timers support strict receiver", (await client.read("id")).enabled===false);
 check("transport clears native timer correctly",calls===1&&clears===1);
 check("default watchdog timers support strict receiver",await withDeadline(async()=>42)===42);
 check("watchdog clears native timer correctly",calls===2&&clears===2);
 const pending=createStateTransport({send:()=>new Promise(()=>{})}).read("id");
 callback();let code;try{await pending}catch(e){code=e.diagnosticCode}
 check("transport timeout still works",code==="MESSAGE_TIMEOUT");
 const timed=withDeadline(()=>new Promise(()=>{}));callback();let rejected=false;try{await timed}catch{rejected=true}
 check("watchdog timeout still works",rejected);
 return R;
}
tests(fs.readFileSync(path.join(__dirname,"../state-transport.js"),"utf8"),fs.readFileSync(path.join(__dirname,"../progress-supervisor.js"),"utf8")).then(r=>console.log(`${r.length} browser timer checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
