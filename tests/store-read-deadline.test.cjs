"use strict";
const {createStore}=require("../store.js");
async function tests(createStore){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let disk={},seq=0,reads=0,writes=0,holdRead=false,holdWrite=false,releaseRead,releaseWrite,enteredWrite,startedWrite;
 const readGate=new Promise(r=>releaseRead=r),writeGate=new Promise(r=>releaseWrite=r);
 const writeStarted=new Promise(r=>enteredWrite=r);
 const storage={get:k=>{reads++;if(holdRead){holdRead=false;return readGate}return Promise.resolve({[k]:disk[k]})},set:async v=>{writes++;if(holdWrite){holdWrite=false;enteredWrite();await writeGate}Object.assign(disk,JSON.parse(JSON.stringify(v)))}};
 const readDeadline=task=>{const result=task();return result===readGate?Promise.reject(Error("read timeout")):result};
 const s=createStore({storage,makeId:()=>"e-"+(++seq),clock:()=>1000,readDeadline});
 const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const outcome=p=>p.then(v=>({ok:true,v}),()=>({ok:false}));
 const a=await s.saveSettings("a",0,cfg),b=await s.saveSettings("b",0,cfg);
 holdRead=true;const first=await outcome(s.arm("a",a.revision));check("timed out read rejects before write",!first.ok&&writes===2);
 const armedB=await s.arm("b",b.revision);check("independent tab continues after abandoned read",armedB.enabled&&writes===3);
 releaseRead({["autocontinue:v1:tab:a"]:a});await Promise.resolve();check("late read cannot trigger stale arm",!(await s.read("a")).enabled&&writes===3);
 holdRead=true;check("preset read timeout rejects",!(await outcome(s.savePreset(0,{name:"test",prompt:"prompt"}))).ok&&writes===3);
 const armedA=await s.arm("a",a.revision);check("same tab recovers on fresh read",armedA.enabled&&writes===4);
 holdWrite=true;const stopping=s.stop("a");await writeStarted;
 let sameDone=false;const same=s.read("a").then(v=>{sameDone=true;return v});
 await Promise.resolve();await Promise.resolve();check("unsettled mutation retains same-record queue ownership",!sameDone);
 const other=await s.read("b");check("unsettled mutation does not block another record",other.enabled&&!sameDone);
 releaseWrite();check("stop completes after actual write settlement",!(await stopping).enabled&&!(await same).enabled);
 check("stopped lease cannot authorize",!(await s.authorize("a",armedA.epoch,armedA.revision)));
 return R;
}
tests(createStore).then(r=>console.log(`${r.length} read deadline checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
