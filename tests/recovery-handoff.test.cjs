'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=process.argv[2]||path.join(__dirname,'..');
const code=fs.readFileSync(path.join(root,'background.js'),'utf8');
const data=new Map();let listener,removed,now=1000,writeError=false,removeError=false;
class Clock extends Date{static now(){return now}}
vm.runInNewContext(code,{URL,Date:Clock,browser:{storage:{session:{get:async k=>({[k]:data.get(k)}),set:async obj=>{if(writeError)throw Error('write failure');for(const [k,v] of Object.entries(obj))data.set(k,structuredClone(v))},remove:async k=>{if(removeError)throw Error('remove failure');data.delete(k)}}},runtime:{onMessage:{addListener:f=>listener=f}},tabs:{onRemoved:{addListener:f=>removed=f}}}});
const send=(type,fields={},id=1,url='https://chatgpt.com/c/full',frameId=0)=>listener({channel:'autocontinue:rollover:0.2.2',type,...fields},{tab:{id},url,frameId});
const prepare=(token='token-1',extra={},id=1,url)=>send('prepare',{token,target:'/',initial:'start',repeat:'next',replaceDraft:false,autoRollover:true,count:7,...extra},id,url);
const consume=(token='token-1',id=1,url='https://chatgpt.com/')=>send('consume',{token},id,url);
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
let passed=0;function pass(label){passed++;console.log('PASS '+label)}
(async()=>{
 assert.equal(await prepare(),true);assert.equal(await consume('token-1',2),null);assert.equal(await consume('wrong'),null);const c=await consume();assert.equal(c.initial,'start');assert.equal(c.repeat,'next');assert.equal(c.count,7);assert.equal(await consume(),null);pass('same-tab token accepted once; other tab and wrong token denied');
 await prepare();const results=await Promise.all([consume(),consume(),consume()]);assert.equal(results.filter(Boolean).length,1);pass('concurrent consumption authorizes at most one resume');
 await prepare();now+=60001;assert.equal(await consume(),null);assert.equal(data.size,0);pass('expired handoff removed without restart');
 await prepare();now--;assert.equal(await consume(),null);pass('clock reversal cannot resume');
 await prepare();assert.equal(await consume('token-1',1,'https://chat.openai.com/'),null);assert.equal(await consume(),null);pass('wrong origin cannot resume');
 await prepare();assert.equal(await consume('token-1',1,'https://chatgpt.com/c/other'),null);assert.equal(await consume(),null);pass('wrong destination cannot resume');
 assert.equal(await prepare('tmp',{target:'/?temporary-chat=true'},1,'https://chatgpt.com/c/full?temporary-chat=true'),true);assert.equal((await consume('tmp',1,'https://chatgpt.com/?temporary-chat=true')).repeat,'next');pass('temporary chat remains temporary');
 for(const url of ['https://chatgpt.com/','https://chatgpt.com/g/g-id/c/full','https://chatgpt.com/c/full?unknown=1','https://example.com/c/full'])assert.notEqual(await prepare('bad',{},1,url),true);pass('unsupported origins, routes, and query options rejected');
 for(const bad of [{token:'bad#token'},{repeat:' '},{count:-1},{count:1.5},{replaceDraft:'true'},{autoRollover:false},{target:'/c/other'}])assert.equal(await prepare('bad',bad),false);pass('malformed or disabled recovery configuration rejected');
 assert.equal(await send('prepare',{token:'x'},1,'https://chatgpt.com/c/full',1),null);pass('subframe request rejected');
 await prepare('old');await prepare('new');await send('cancel',{token:'old'});assert.equal((await consume('new')).repeat,'next');pass('stale cancel cannot clear a newer handoff');
 await prepare();await send('cancel',{token:'token-1'});assert.equal(await consume(),null);pass('explicit cancellation clears matching handoff');
 await prepare();removed(1);await flush();assert.equal(await consume(),null);pass('tab close clears pending handoff');
 writeError=true;assert.equal(await prepare(),null);assert.equal(await consume(),null);writeError=false;pass('failed persistence cannot authorize recovery');
 await prepare();removeError=true;assert.equal(await consume(),null);removeError=false;await send('cancel',{token:'token-1'});assert.equal(data.size,0);pass('failed one-time removal cannot authorize resume');
 console.log(passed+' additional handoff checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
