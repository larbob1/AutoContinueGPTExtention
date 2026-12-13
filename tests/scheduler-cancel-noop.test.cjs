"use strict";
const {createActionScheduler}=require("../action-scheduler.js");
async function tests(createActionScheduler){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,writes=0,reads=0,data={},fail=false;
 const key="autocontinue:action-window:v1";
 const storage={get:async k=>{reads++;return {[k]:data[k]===undefined?undefined:JSON.parse(JSON.stringify(data[k]))}},set:async v=>{writes++;if(fail)throw Error("write unavailable");Object.assign(data,JSON.parse(JSON.stringify(v)))}};
 let s=createActionScheduler({storage,clock:()=>now});
 fail=true;check("cancelling before any scheduler state exists is read only",await s.cancel("absent")===true&&writes===0&&reads===1);
 fail=false;const g=await s.acquire("first");check("initial reservation created",g.expiresAt===6000&&writes===1);
 fail=true;check("cancelling active owner without waiter does not write or release reservation",await s.cancel("first")&&writes===1&&data[key].grant.owner==="first");
 check("unrelated absent waiter is a no-op",await s.cancel("other")&&writes===1);
 fail=false;check("second owner waits during active window",await s.acquire("second")===null&&writes===2);
 check("actual waiter cancellation persists removal",await s.cancel("second")&&writes===3&&data[key].waiters.length===0);
 check("repeated cancellation does not write",await s.cancel("second")&&writes===3);
 check("new waiter admitted",await s.acquire("third")===null&&writes===4);
 now=17000;fail=true;check("expired waiter cancellation does not write",await s.cancel("third")&&writes===4);
 fail=false;s=createActionScheduler({storage,clock:()=>now});check("expired waiter cannot obstruct new grant after restart",!!await s.acquire("fresh")&&data[key].grant.owner==="fresh"&&data[key].waiters.length===0);
 now=16000;check("clock reversal still rejects cancellation",await s.cancel("fresh")===false&&writes===5);
 return R;
}
tests(createActionScheduler).then(r=>console.log(`${r.length} scheduler cancellation write checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
