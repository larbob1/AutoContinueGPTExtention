"use strict";
const {createProgressSupervisor}=require("../progress-supervisor.js");
const {installBackgroundTransport}=require("../state-transport.js");
async function tests(createProgressSupervisor,installBackgroundTransport){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,active=null,reads=0,creates=0,fail=true,hold=false,release,gate,logs=[],listener;
 const api={alarms:{onAlarm:{addListener(){}},get:async()=>{reads++;return active},create(n,v){creates++;if(fail)throw Error("failure");if(hold){gate=new Promise(r=>release=()=>{active={name:n,periodInMinutes:v.periodInMinutes,scheduledTime:now+60000};r()});return gate}active={name:n,periodInMinutes:v.periodInMinutes,scheduledTime:now+60000}}},tabs:{query:async()=>[],onRemoved:{addListener(){}}},runtime:{onMessage:{addListener(f){listener=f}}}};
 const deadline=task=>{const value=task();return gate&&value===gate?Promise.reject(Error("deadline")):value};
 const s=createProgressSupervisor({api,bridge:{},watch:()=>{},clock:()=>now,deadline,report:m=>logs.push(m)});
 check("initial registration failure visible",!(await s.alarmReady)&&creates===1&&logs.length===1);
 fail=false;now+=59999;await Promise.all(Array.from({length:100},()=>s.retryAlarm()));check("failed registration retry rate limited",creates===1&&reads===1);
 now++;hold=true;const a=s.retryAlarm(),b=s.retryAlarm();check("concurrent retries coalesce",a===b);
 check("uncertain registration reports failure",!(await a)&&creates===2&&logs.length===2);
 now+=120000;await s.retryAlarm();check("pending registration is not replaced",creates===2&&reads===2);
 release();await Promise.resolve();hold=false;check("late creation confirmed by fresh lookup",await s.retryAlarm()&&creates===2&&reads===3);
 const scheduled=active.scheduledTime;now+=120000;await s.retryAlarm();check("confirmed alarm never reset by activity",active.scheduledTime===scheduled&&creates===2&&reads===3);
 let activity=0,resolveActivity;const pending=new Promise(r=>resolveActivity=r);
 installBackgroundTransport({api,bridge:{handle:async m=>{if(m.type==="read")return {enabled:false};throw Error("denied")}},onActivity:()=>{activity++;return pending}});
 check("confirmed command does not await maintenance",(await listener({channel:"autocontinue:state:v1",type:"read"},{})).ok&&activity===1);
 check("failed command does not trigger maintenance",!(await listener({channel:"autocontinue:state:v1",type:"arm"},{})).ok&&activity===1);
 check("foreign channel does not trigger maintenance",listener({channel:"other",type:"read"},{})===undefined&&activity===1);
 resolveActivity();
 return R;
}
tests(createProgressSupervisor,installBackgroundTransport).then(r=>console.log(`${r.length} alarm retry checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
