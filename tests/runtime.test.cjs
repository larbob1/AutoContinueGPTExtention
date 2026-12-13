"use strict";
const {createRuntime}=require("../runtime.js");
async function runTests(createRuntime){
 const results=[],clone=x=>JSON.parse(JSON.stringify(x));
 function check(n,v){if(!v)throw Error(n);results.push(n)}
 function fixture(){
  let now=1000,rec={enabled:true,epoch:"a",revision:0,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},checkpoint:null};
  let obs={guardToken:"a",pageId:"p",ready:true,online:true,busy:false},effects=[],failWrite=false,failStop=false,allow=true,after=null,auth=null,outcome=true,throws=false,failRollback=false;
  const store={async read(){return clone(rec)},async checkpoint(id,e,v,state){if(failWrite){failWrite=false;throw Error("disk")};if(!rec.enabled||e!==rec.epoch||v!==rec.revision)throw Error("stale");rec={...rec,revision:rec.revision+1,checkpoint:{state:clone(state)}};if(after)await after();return clone(rec)},async authorize(id,e,v){if(auth)await auth();return allow&&rec.enabled&&e===rec.epoch&&v===rec.revision},async stop(){if(failStop){failStop=false;throw Error("disk")};rec={...rec,enabled:false,epoch:null,revision:rec.revision+1,checkpoint:null};return clone(rec)}};
  const rt=createRuntime({id:"tab",store,clock:()=>now,observe:()=>({...obs}),decide:s=>s.phase==="verify"?{action:"wait",state:s}:{action:"send-repeat",state:{...s,phase:"verify",deadline:20000,expectedKind:"repeat",operationPage:"p"}},execute:a=>{effects.push({a,phase:rec.checkpoint.state.phase});if(throws)throw Error("uncertain");if(failRollback&&outcome===false){failWrite=true;failRollback=false}return outcome}});
  return {rt,effects,get rec(){return rec},change:x=>Object.assign(obs,x),after:x=>after=x,auth:x=>auth=x,failWrite:()=>failWrite=true,failStop:()=>failStop=true,deny:()=>allow=false,advance:x=>now+=x,outcome:x=>outcome=x,failRollback:()=>failRollback=true,throws:()=>throws=true,arm:()=>{rec={...rec,enabled:true,epoch:"b",revision:rec.revision+1,checkpoint:null}}};
 }
 let f=fixture();await f.rt.tick();check("checkpoint precedes side effect",f.effects.length===1&&f.effects[0].phase==="verify");await f.rt.tick();check("no blind replay",f.effects.length===1);
 f=fixture();f.failWrite();await f.rt.tick();check("failed write blocks action",f.effects.length===0);await f.rt.tick();check("write failure recovers",f.effects.length===1);
 f=fixture();f.after(()=>{throw Error("checkpoint acknowledgement lost")});await f.rt.tick();
 check("lost acknowledgement leaves durable intent but no click",f.rec.checkpoint.state.phase==="verify"&&f.effects.length===0);
 f.after(null);await f.rt.tick();
 check("next read reconciles exact unapplied checkpoint",f.rec.checkpoint.state.phase==="idle"&&f.effects.length===0);
 await f.rt.tick();check("reconciled intent permits fresh action",f.effects.length===1);
 f=fixture();f.after(()=>{throw Error("checkpoint acknowledgement lost")});await f.rt.tick();
 f.after(null);f.arm();await f.rt.tick();
 check("lost acknowledgement cannot roll back a replacement lease",f.rec.epoch==="b"&&f.effects.length===1);
 f=fixture();f.after(()=>{throw Error("checkpoint acknowledgement lost")});await f.rt.tick();
 f.after(null);await f.rt.stop();await f.rt.tick();
 check("stop wins over unapplied reconciliation",!f.rec.enabled&&f.effects.length===0);
 f=fixture();f.deny();await f.rt.tick();check("denied lease blocks action",f.effects.length===0);
 check("definite non-execution on authorization denial rolls back",f.rec.checkpoint.state.phase==="idle");
 f=fixture();f.auth(()=>{throw Error("authorization transport failed")});await f.rt.tick();
 check("authorization exception cannot strand an unapplied send intent",f.effects.length===0&&f.rec.checkpoint.state.phase==="idle");
 f.auth(null);await f.rt.tick();check("fresh authorization resumes after rollback",f.effects.length===1);
 f=fixture();f.auth(()=>f.advance(6000));await f.rt.tick();
 check("expired observation after authorization rolls back",f.effects.length===0&&f.rec.checkpoint.state.phase==="idle");
 f=fixture();f.after(()=>f.change({guardToken:"b"}));await f.rt.tick();check("stale observation blocks action",f.effects.length===0);check("unapplied action rolls back",f.rec.checkpoint.state.phase==="idle");
 f=fixture();f.after(()=>f.advance(6000));await f.rt.tick();check("lag invalidates action",f.effects.length===0);
 f=fixture();f.after(()=>f.change({usageLimited:true}));await f.rt.tick();check("late usage limit blocks action",f.effects.length===0);
 f=fixture();f.auth(()=>f.change({attachment:true}));await f.rt.tick();check("late attachment blocks action",f.effects.length===0);
 f=fixture();f.after(()=>f.rt.stop());await f.rt.tick();check("stop during write blocks action",f.effects.length===0&&!f.rec.enabled);
 f=fixture();f.auth(()=>f.rt.stop());await f.rt.tick();check("stop during authorization blocks action",f.effects.length===0&&!f.rec.enabled);
 f=fixture();f.failStop();await f.rt.stop();await f.rt.tick();check("failed persisted stop still stops locally",f.effects.length===0&&f.rec.enabled);f.advance(5000);await f.rt.tick();check("failed stop persistence retried",!f.rec.enabled);
 f=fixture();await f.rt.stop();f.arm();await f.rt.tick();check("stop latch survives external arm",f.effects.length===0);f.rt.resumeAfterArm("b");await f.rt.tick();check("explicit rearm resumes",f.effects.length===1);
 f=fixture();f.outcome(false);await f.rt.tick();check("definitely unapplied effect rolls back",f.rec.checkpoint.state.phase==="idle");
 f=fixture();f.outcome(false);f.failRollback();await f.rt.tick();
 check("failed rollback retains verify checkpoint",f.rec.checkpoint.state.phase==="verify"&&f.effects.length===1);
 await f.rt.tick();check("definitely unapplied effect reconciled after rollback failure",f.rec.checkpoint.state.phase==="idle"&&f.effects.length===1);
 f.outcome(true);await f.rt.tick();check("fresh effect resumes after reconciliation",f.effects.length===2);
 f=fixture();f.throws();await f.rt.tick();check("ambiguous effect retains checkpoint",f.rec.checkpoint.state.phase==="verify");await f.rt.tick();check("ambiguous effect not replayed",f.effects.length===1);
 f=fixture();const a=f.rt.tick(),b=f.rt.tick();check("overlapping ticks coalesce",a===b);await Promise.all([a,b]);check("only one side effect",f.effects.length===1);
 f=fixture();f.change({guardToken:""});await f.rt.tick();check("missing guard fails closed",f.effects.length===0);
 return results;
}
runTests(createRuntime).then(r=>console.log(`${r.length} runtime tests passed`)).catch(e=>{console.error(e);process.exitCode=1});
