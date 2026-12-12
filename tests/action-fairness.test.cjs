"use strict";
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=0,fail=false;const disk={};
 const storage={async get(k){return {[k]:disk[k]===undefined?undefined:JSON.parse(JSON.stringify(disk[k]))}},async set(v){if(fail){fail=false;throw Error("disk")}Object.assign(disk,JSON.parse(JSON.stringify(v)))}};
 const make=()=>createActionScheduler({storage,clock:()=>now});
 let s=make();
 const ids=Array.from({length:20},(_,i)=>"tab-"+i);
 const grants=await Promise.all(ids.map(x=>s.acquire(x)));
 check("20 simultaneous requests grant once",grants.filter(Boolean).length===1&&!!grants[0]);
 const order=[ids[0]];
 for(let round=1;round<20;round++){
  now=round*5000;s=make();
  // Reverse request frequency to stress FIFO; all waiting tabs remain live.
  const arrivals=[...ids].reverse();
  for(const id of arrivals){const g=await s.acquire(id);if(g)order.push(id)}
 }
 check("all 20 tabs served in original FIFO order despite reversed polling",order.join()===ids.join());
 check("no duplicate grants in first round",new Set(order).size===20);
 const key="autocontinue:action-window:v1";delete disk[key];now=100000;s=make();
 await s.acquire("a");await s.acquire("b");await s.acquire("c");
 now+=5000;check("later tab cannot jump queue",await s.acquire("c")===null);
 s=make();check("queue survives background restart",!!await s.acquire("b"));
 now+=5000;check("cancel removes waiting owner",await s.cancel("c"));
 check("cancelled head does not block next",!!await s.acquire("d"));
 check("cancel cannot prematurely release active window",await s.cancel("d")&&await s.acquire("e")===null);
 now+=5000;check("next waiter receives expired window",!!await s.acquire("e"));
 delete disk[key];now=200000;s=make();await s.acquire("a");await s.acquire("stale");await s.acquire("live");
 now+=10000;check("live waiter refresh preserves original queue place",await s.acquire("live")===null);
 now+=5000;check("abandoned waiter expires and live tab proceeds",!!await s.acquire("live"));
 now-=1;check("clock reversal blocks grants",await s.acquire("x")===null);
 now+=5001;fail=true;let error=false;try{await s.acquire("x")}catch{error=true}check("storage failure rejects grant",error);
 check("scheduler retries after failed write",!!await s.acquire("x"));
 disk[key]={owner:"legacy",issuedAt:now,expiresAt:now+5000};s=make();
 check("legacy active grant preserved",await s.acquire("next")===null);
 now+=5000;check("legacy migration continues with fair queue",!!await s.acquire("next"));
 return R;
}
tests(createActionScheduler).then(r=>console.log(`${r.length} fairness checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
