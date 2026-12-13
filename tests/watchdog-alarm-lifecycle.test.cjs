"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
async function tests(createProgressSupervisor){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 const name="autocontinue-progress-v1";let active,creates=0,logs=[],listeners=[],getError=false,createError=false;
 const api={alarms:{onAlarm:{addListener(f){listeners.push(f)}},get:async n=>{if(getError)throw Error("read");return active},create(n,v){creates++;if(createError)throw Error("write");active={name:n,periodInMinutes:v.periodInMinutes,scheduledTime:12345}}},tabs:{query:async()=>[]}};
 const create=()=>createProgressSupervisor({api,bridge:{},watch:()=>{},deadline:task=>task(),report:s=>logs.push(s)});
 let s=create();check("missing alarm created",await s.alarmReady&&creates===1&&active.periodInMinutes===1);
 active.scheduledTime=23456;s=create();check("restart preserves existing scheduled alarm",await s.alarmReady&&creates===1&&active.scheduledTime===23456);
 active.periodInMinutes=2;s=create();check("incorrect cadence replaced",await s.alarmReady&&creates===2&&active.periodInMinutes===1);
 active.scheduledTime=NaN;s=create();check("invalid alarm replaced",await s.alarmReady&&creates===3);
 getError=true;s=create();check("lookup failure reported without resetting uncertain alarm",!(await s.alarmReady)&&creates===3&&logs.at(-1)==="Watchdog alarm initialization failed");
 getError=false;active=null;createError=true;s=create();check("registration failure reported",!(await s.alarmReady)&&logs.length===2);
 createError=false;s=create();check("later initialization recovers",await s.alarmReady&&creates===5);
 check("alarm listener registered before initialization",listeners.length===7);
 return R;
}
tests(createProgressSupervisor).then(r=>console.log(`${r.length} alarm lifecycle checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
