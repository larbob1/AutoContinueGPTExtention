const fs=require('node:fs');
const path=require('node:path');
async function testLifecycle(source,URLCtor=URL) {
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const events={}; const event=name=>({addListener:fn=>{events[name]=fn;}});
  const data={}, tabs=new Map(), alive=new Set(), injections=[];
  const session={
    async get(key){return key===null?{...data}:{[key]:data[key]};},
    async set(values){Object.assign(data,JSON.parse(JSON.stringify(values)));},
    async remove(keys){for(const key of [].concat(keys))delete data[key];}
  };
  let alarm=null,seq=0;
  const browser={
    storage:{session,local:session},
    runtime:{onMessage:event('message'),onStartup:event('startup'),onInstalled:event('installed')},
    alarms:{get:async()=>alarm,create:(_name,options)=>{alarm=options;},onAlarm:event('alarm')},
    tabs:{query:async()=>Array.from(tabs,([id,tab])=>({id,...tab})),onUpdated:event('updated'),onActivated:event('activated'),get:async id=>tabs.get(id),sendMessage:async id=>{if(!alive.has(id))throw Error('missing script');return {alive:true};},onRemoved:event('removed')},
    permissions:{onAdded:event('permissions')},
    scripting:{executeScript:async request=>{injections.push(request.target.tabId);}}
  };
  const code=source.slice(source.indexOf('(() => {')).replace(/\}\)\(\);\s*$/, 'return {monitorArmedTabs,ensureMonitor,scanOpenChatTabs,ensureTabPanel};})();');
  const harness=new Function('browser','crypto','URL','const globalThis={browser};return '+code)(browser,{randomUUID:()=>String(++seq)},URLCtor);
  const message=(tabId,type,extra={})=>new Promise((resolve,reject)=>{
    events.message({type,tabId,...extra},{tab:{id:tabId},frameId:0},r=>r.ok?resolve(r.value):reject(Error(r.error)));
  });
  const cp=(tabId,updated=1)=>({tabId,path:'/c/test',updated,count:7,watchdogAt:1200000,serviceHold:true,serviceHoldPath:'/c/test',expected:'private prompt'});
  await harness.ensureMonitor();
  assert(alarm?.periodInMinutes===1,'missing browser alarm');
  const first=(await message(1,'tab-run-arm')).run;
  assert(first.armed&&first.epoch,'arm not persisted');
  const saved=(await message(1,'tab-run-checkpoint',{epoch:first.epoch,checkpoint:cp(1)})).run;
  assert(saved.checkpoint.serviceHold&&saved.checkpoint.count===7&&!('expected' in saved.checkpoint),'checkpoint metadata not isolated');
  assert((await message(1,'tab-run-get')).run.epoch===first.epoch,'reload lost arm');
  assert((await message(2,'tab-run-get')).run===null,'different tab armed');
  await message(1,'tab-run-checkpoint',{epoch:first.epoch,checkpoint:cp(1,0)});
  assert((await message(1,'tab-run-get')).run.checkpoint.updated===1,'stale checkpoint accepted');
  await message(1,'tab-run-stop');
  await message(1,'tab-run-checkpoint',{epoch:first.epoch,checkpoint:cp(1,3)});
  assert(!(await message(1,'tab-run-get')).run.armed,'late checkpoint revived stopped tab');
  const second=(await message(1,'tab-run-arm')).run;
  await message(1,'tab-run-checkpoint',{epoch:first.epoch,checkpoint:cp(1,4)});
  assert(second.epoch!==first.epoch&&(await message(1,'tab-run-get')).run.checkpoint===null,'old lease altered new run');
  for (let id=1;id<=5;id++) {
    tabs.set(id,{url:id===4?'https://example.com/':'https://chatgpt.com/',status:'complete',discarded:id===5});
    if(id>1)await message(id,'tab-run-arm');
  }
  alive.add(2);await message(3,'tab-run-stop');
  await harness.monitorArmedTabs();
  assert(JSON.stringify(injections)===JSON.stringify([1]),'monitor injected into healthy, stopped, unrelated or discarded tab');
  alive.add(1);await harness.monitorArmedTabs();
  assert(injections.length===1,'healthy controller injected twice');
  // UI injection is independent of arming. A stopped tab may display its panel,
  // but the injection must not alter the persisted Stop state.
  await harness.scanOpenChatTabs();
  assert(JSON.stringify(injections)===JSON.stringify([1,3]),'open-tab scan failed or targeted unrelated tabs');
  assert(!(await message(3,'tab-run-get')).run.armed,'panel scan revived stopped run');
  alive.add(3);
  tabs.set(6,{url:'https://chatgpt.com/',status:'complete'});
  events.updated(6,{status:'complete'},tabs.get(6));
  await harness.ensureTabPanel(6);
  await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert(injections.includes(6),'page-load initialization failed');
  assert((await message(6,'tab-run-get')).run===null,'page load enabled a new tab');
  events.removed(1);await message(2,'tab-run-get');
  assert((await message(1,'tab-run-get')).run===null,'closed tab lease retained');
  return ['alarm configured','durable arm','reload persistence','tab isolation','metadata privacy and service hold','stale checkpoint rejected','stop cannot be revived','new lease isolation','missing controller reinjection','healthy/off/unrelated/discarded tabs excluded','closed tab cleanup','existing open tabs initialized','stopped tabs remain stopped','page-load initialization'];
}
testLifecycle(fs.readFileSync(path.join(__dirname,'..','background.js'),'utf8')).then(results=>{
  for(const name of results)console.log('PASS '+name);
  console.log(results.length+' lifecycle checks passed');
}).catch(error=>{console.error(error);process.exitCode=1;});
