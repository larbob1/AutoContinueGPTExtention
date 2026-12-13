"use strict";
const {createStore}=require("../store.js");
async function tests(createStore){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let seq=0,now=1000,holdKey=null,disk={},writes=[],release,enter;
 const started=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 const key=id=>"autocontinue:v1:tab:"+id;
 const s=createStore({storage:{get:async k=>({[k]:disk[k]}),set:async v=>{const k=Object.keys(v)[0];writes.push(k);if(k===holdKey){holdKey=null;enter();await gate}Object.assign(disk,JSON.parse(JSON.stringify(v)))}},makeId:()=>"id-"+(++seq),clock:()=>now});
 const cfg={startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false};
 const arm=async id=>{const a=await s.saveSettings(id,0,cfg);return s.arm(id,a.revision)};
 const [a,b]=await Promise.all([arm("a"),arm("b")]);
 holdKey=key("a");const pending=s.checkpoint("a",a.epoch,a.revision,{phase:"idle"});await started;
 let sameDone=false;const same=s.authorize("a",a.epoch,a.revision).then(v=>{sameDone=true;return v});
 const stop=s.stop("a");
 const outcome=p=>p.then(v=>({ok:true,v}),()=>({ok:false}));
 const stale=outcome(s.checkpoint("a",a.epoch,a.revision,{phase:"idle"}));
 async function settled(p){let done=false,v;const tracked=p.then(x=>{v=x;done=true});for(let i=0;i<500&&!done;i++)await Promise.resolve();if(!done)throw Error("Independent record blocked");await tracked;return v}
 check("independent read succeeds during pending mutation",(await settled(s.read("b"))).enabled);
 const cp=await settled(s.checkpoint("b",b.epoch,b.revision,{phase:"idle"}));check("independent checkpoint advances revision",cp.revision===b.revision+1);
 check("independent authorization succeeds",await settled(s.authorize("b",b.epoch,cp.revision)));
 check("independent stop succeeds",!(await settled(s.stop("b"))).enabled);
 const lib=await settled(s.savePreset(0,{name:"Project",prompt:"prompt"}));check("library remains independent",lib.revision===1);
 check("same record commands remain ordered",!sameDone&&writes.filter(k=>k===key("a")).length===3);
 release();const ac=await pending;check("pending checkpoint confirmed only on settlement",ac.revision===a.revision+1);
 check("queued authorization sees newer revision",!(await same));
 const off=await stop;check("queued Stop revokes lease",!off.enabled&&off.epoch===null);
 check("stale checkpoint cannot revive stopped record",!(await stale).ok);
 const next=await s.arm("a",off.revision);check("fresh lease works after lane drains",next.enabled&&next.epoch!==a.epoch);
 check("other record remains stopped",!(await s.read("b")).enabled);
 return R;
}
tests(createStore).then(r=>console.log(`${r.length} per-record storage checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
