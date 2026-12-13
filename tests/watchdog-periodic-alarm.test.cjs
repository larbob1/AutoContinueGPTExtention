"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
async function tests(createProgressSupervisor){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,active=null,reads=0,creates=0,failRead=false,holdRead=false,release,logs=[];
 const api={alarms:{onAlarm:{addListener(){}},get:async()=>{reads++;if(failRead)throw Error("read");if(holdRead)await new Promise(r=>release=r);return active},create(n,v){creates++;active={name:n,periodInMinutes:v.periodInMinutes,scheduledTime:now+60000}}},tabs:{query:async()=>[]}};
 const s=createProgressSupervisor({api,bridge:{},watch:()=>{},clock:()=>now,deadline:task=>task(),report:m=>logs.push(m)});
 check("initial alarm confirmed",await s.alarmReady&&creates===1&&reads===1);
 now+=299999;await Promise.all(Array.from({length:100},()=>s.retryAlarm()));check("ordinary activity does not repeatedly inspect alarm",reads===1&&creates===1);
 now++;const original=active.scheduledTime;check("healthy alarm rechecked without replacement",await s.retryAlarm()&&reads===2&&creates===1&&active.scheduledTime===original);
 active=null;now+=300000;holdRead=true;const a=s.retryAlarm(),b=s.retryAlarm();check("concurrent periodic checks coalesce",a===b);holdRead=false;release();check("missing alarm recreated",await a&&reads===3&&creates===2);
 now+=300000;failRead=true;check("uncertain alarm lookup fails without blind recreation",!(await s.retryAlarm())&&creates===2&&logs.length===1);
 failRead=false;now+=59999;check("failed periodic lookup respects retry cooldown",!(await s.retryAlarm())&&reads===4);
 now++;check("fresh lookup reconfirms existing alarm",await s.retryAlarm()&&reads===5&&creates===2);
 now-=120000;check("clock rollback does not indefinitely suppress checks",await s.retryAlarm()&&reads===6&&creates===2);
 active.periodInMinutes=2;now+=300000;check("invalid alarm cadence repaired",await s.retryAlarm()&&creates===3&&active.periodInMinutes===1);
 return R;
}
tests(createProgressSupervisor).then(r=>console.log(`${r.length} periodic alarm checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
