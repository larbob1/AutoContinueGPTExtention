"use strict";
const {createStore}=require("../store.js");
async function runTests(createStore){
 const data={},results=[];let seq=0,fail=false;
 const storage={async get(k){return Object.hasOwn(data,k)?{[k]:JSON.parse(JSON.stringify(data[k]))}:{}},async set(v){if(fail){fail=false;throw Error("disk failure")}Object.assign(data,JSON.parse(JSON.stringify(v)))}};
 const create=()=>createStore({storage,makeId:()=>"id-"+(++seq),clock:()=>1234});
 let s=create();
 function check(n,v){if(!v)throw Error(n);results.push(n)}
 async function reject(n,fn){let rejected=false;try{await fn()}catch{rejected=true}check(n,rejected)}
 const a=await s.read("tab-a");check("fresh tab disabled",!a.enabled&&a.revision===0);
 await reject("cannot arm without starter",()=>s.arm("tab-a",0));
 const cfg={startingPrompt:"start\nline",repeatingPrompt:"continue",replaceDraft:false};
 const b=await s.saveSettings("tab-a",0,cfg);check("settings persist exactly",b.settings.startingPrompt===cfg.startingPrompt);
 await reject("invalid draft policy rejected",()=>s.saveSettings("tab-a",b.revision,{...cfg,replaceDraft:"false"}));
 const c=await s.arm("tab-a",b.revision);check("arm creates lease",c.enabled&&!!c.epoch);
 await reject("no editing while enabled",()=>s.saveSettings("tab-a",c.revision,cfg));
 await reject("double arm rejected",()=>s.arm("tab-a",c.revision));
 const cp={phase:"verify",deadline:1200000,expectedKind:"start",operationPage:"page",attempts:1,recoveryAttempts:3,startingPrompt:"secret",repeatingPrompt:"secret"};
 const d=await s.checkpoint("tab-a",c.epoch,c.revision,cp);
 check("checkpoint stores allowlisted fields only",!Object.hasOwn(d.checkpoint.state,"startingPrompt")&&d.checkpoint.state.phase==="verify");
 check("checkpoint timestamp saved",d.checkpoint.updated===1234);
 check("recovery backoff survives checkpoint",d.checkpoint.state.recoveryAttempts===3);
 check("current lease authorized",await s.authorize("tab-a",c.epoch,d.revision));
 check("stale revision unauthorized",!(await s.authorize("tab-a",c.epoch,c.revision)));
 await reject("stale checkpoint rejected",()=>s.checkpoint("tab-a",c.epoch,c.revision,cp));
 await reject("malformed checkpoint rejected",()=>s.checkpoint("tab-a",c.epoch,d.revision,{phase:"verify"}));
 s=create();const reopened=await s.read("tab-a");check("new store restores checkpoint",reopened.enabled&&reopened.checkpoint.state.phase==="verify");
 check("unrelated tab disabled",!(await s.read("tab-b")).enabled);
 const stopped=await s.stop("tab-a");check("stop clears lease and checkpoint",!stopped.enabled&&stopped.epoch===null&&stopped.checkpoint===null);
 await reject("stale checkpoint cannot revive stopped run",()=>s.checkpoint("tab-a",c.epoch,d.revision,cp));
 check("stopped lease unauthorized",!(await s.authorize("tab-a",c.epoch,stopped.revision)));
 s=create();check("stop persists across store restart",!(await s.read("tab-a")).enabled);
 const e=await s.arm("tab-a",stopped.revision);check("rearm creates distinct lease",e.epoch!==c.epoch);
 await reject("old lease rejected after rearm",()=>s.checkpoint("tab-a",c.epoch,e.revision,cp));
 const writes=await Promise.allSettled([s.checkpoint("tab-a",e.epoch,e.revision,cp),s.checkpoint("tab-a",e.epoch,e.revision,cp)]);
 check("competing checkpoints only one succeeds",writes.filter(x=>x.status==="fulfilled").length===1);
 fail=true;await reject("failed stop not falsely confirmed",()=>s.stop("tab-a"));check("storage failure leaves prior state", (await s.read("tab-a")).enabled);
 const stopped2=await s.stop("tab-a");check("queue recovers after failed write",!stopped2.enabled);
 const p=await s.savePreset(0,{name:" Project ",prompt:"first"});check("named prompt saved",p.preset.name==="Project");
 await reject("case insensitive duplicate rejected",()=>s.savePreset(p.revision,{name:"PROJECT",prompt:"second"}));
 await reject("stale library update rejected",()=>s.savePreset(0,{name:"Other",prompt:"second"}));
 const q=await s.savePreset(p.revision,{id:p.preset.id,name:"Project",prompt:"new"});check("update keeps same preset identity",q.preset.id===p.preset.id);
 check("preset persists across store restart",(await create().listPresets()).items[0].prompt==="new");
 const z=await s.deletePreset(q.revision,q.preset.id);check("delete removes only saved preset",z.items.length===0&&(await s.read("tab-a")).settings.startingPrompt===cfg.startingPrompt);
 await reject("unknown tab identity rejected",()=>s.read(""));
 return results;
}
runTests(createStore).then(r=>console.log(`${r.length} storage tests passed`)).catch(e=>{console.error(e);process.exitCode=1});
