"use strict";
const {createStateTransport}=require("../state-transport.js");
async function tests(createStateTransport){
 const results=[],check=(n,v)=>{if(!v)throw Error(n);results.push(n)};
 const timers={set:()=>1,clear:()=>{}};
 async function code(send,method="read",t=timers){try{await createStateTransport({send,timers:t})[method]("tab");return null}catch(e){return e.diagnosticCode}}
 check("rejected send is classified",await code(async()=>{throw Error("private detail")})==="MESSAGE_REJECTED");
 check("absent reply is classified",await code(async()=>undefined)==="MESSAGE_NO_RESPONSE");
 check("invalid record is classified",await code(async()=>({ok:true,value:{}}))==="INVALID_RECORD");
 check("invalid library is classified",await code(async()=>({ok:true,value:{}}),"listPresets")==="INVALID_LIBRARY");
 check("expired request is classified",await code(()=>new Promise(()=>{}),"read",{set:f=>{f();return 1},clear:()=>{}})==="MESSAGE_TIMEOUT");
 check("unknown background failure is sanitized",await code(async()=>({ok:false,code:"secret"}))==="STATE_COMMAND_FAILED");
 return results;
}
tests(createStateTransport).then(r=>console.log(`${r.length} transport diagnostic checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
