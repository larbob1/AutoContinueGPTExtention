const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=process.argv[2]||require('node:path').join(__dirname,'..');
const bgCode=fs.readFileSync(root+'/background.js','utf8'),loopCode=fs.readFileSync(root+'/loop.js','utf8');
let now=1000,seq=0; class ClockDate extends Date {constructor(...args){super(...(args.length?args:[now]))}static now(){return now}};const records={},calls=[];let listener;
const BG={URL,Date:ClockDate,browser:{storage:{session:{get:async k=>({[k]:records[k]}),set:async v=>Object.assign(records,structuredClone(v)),remove:async k=>{delete records[k]}}},runtime:{onMessage:{addListener:f=>listener=f}},tabs:{onRemoved:{addListener(){}}}}};
vm.runInNewContext(bgCode,BG);
function page(id,path='/c/full',opts={}){
 let handler,nav=null,delayResolve=null,alerts=(opts.alerts||[]).slice(),value=opts.draft||'',sent=[],reply=null,busy=opts.busy===true,timers=[],tick=0;
 const el=text=>({innerText:text,textContent:text,getClientRects:()=>[{}],closest:()=>null,getAttribute:()=>null});
 class Textarea{get value(){return value}set value(v){value=v}focus(){}dispatchEvent(){}getClientRects(){return [{}]}}
 const editor=new Textarea();
 const button={...el(''),get disabled(){return !value||busy},click(){sent.push(value);value='';reply=el('Response '+sent.length)}};
 const location={...new URL('https://chatgpt.com'+path),href:'https://chatgpt.com'+path,pathname:new URL('https://chatgpt.com'+path).pathname,search:new URL('https://chatgpt.com'+path).search,hash:new URL('https://chatgpt.com'+path).hash,assign(t){nav=t}};
 const context={HTMLTextAreaElement:Textarea,Event:class{},InputEvent:class{},KeyboardEvent:class{},crypto:{randomUUID:()=>`test-token-${++seq}`},Date:ClockDate,setTimeout(fn,ms){const t={fn,ms};timers.push(t);return t},clearTimeout(t){timers=timers.filter(v=>v!==t)},location,history:{state:null,replaceState(_,__,path){location.href='https://chatgpt.com'+path;location.hash=''}},document:{querySelector:()=>null,querySelectorAll(s){if(s.includes('[role=alert]'))return alerts.map(el);if(s.includes('[data-testid*=file-preview]'))return opts.attachment?[el('file')]:[];if(s.includes('stop-button'))return busy?[button]:[];if(s.includes('[data-message-author-role="assistant"]'))return reply?[reply]:[];if(s.includes('#prompt-textarea'))return [editor];if(s.includes('send-button'))return [button];return []}},window:{},browser:{runtime:{onMessage:{addListener:f=>handler=f},sendMessage:async m=>{calls.push({id,type:m.type});if(m.type==='prepare'&&opts.delay)await new Promise(r=>delayResolve=r);return listener(m,{tab:{id},frameId:0,url:location.href})}}}};
 vm.runInNewContext(loopCode,context);
 const send=m=>handler(m);return {send,start:(auto=true)=>send({type:'start',initial:'Starter',repeat:'Repeat',replaceDraft:false,autoRollover:auto}),status:()=>send({type:'status'}),stop:()=>send({type:'stop'}),get nav(){return nav},get sent(){return sent},get value(){return value},addAlert:t=>alerts.push(t),release:()=>delayResolve?.(),async advance(){const due=timers.shift();if(due){now+=due.ms;due.fn()}await flush()}};
}
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
const FULL='This conversation has reached its maximum length', USAGE='Usage limit reached';
(async()=>{
 let p=page(1,'/c/full',{alerts:[FULL]});await p.start();await flush();assert.match(p.nav,/^\/#autocontinue-recovery=test-token-/);const dest=p.nav;p=page(1,dest);await flush();for(let i=0;i<16&&p.sent.length<2;i++)await p.advance();assert.deepEqual(p.sent.slice(0,2),['Starter','Repeat']);await p.stop();assert.equal(Object.keys(records).length,0);console.log('PASS simulated cross-document length recovery and continuation');
 p=page(1,'/');await flush();assert.equal((await p.status()).running,false);console.log('PASS reload remains stopped');
 for(const [label,opts,auto,path] of [['default off',{alerts:[FULL]},false],['usage priority',{alerts:[USAGE,FULL]},true],['draft',{alerts:[FULL],draft:'keep'},true],['attachment',{alerts:[FULL],attachment:true},true],['generation',{alerts:[FULL],busy:true},true],['ambiguous',{alerts:['This conversation has reached its limit']},true],['scoped',{alerts:[FULL]},true,'/g/g-test/c/full']]){const old=calls.length;p=page(++seq+100,path||'/c/full',opts);await p.start(auto);await flush();assert.equal(p.nav,null);assert.equal(p.sent.length,0);assert.equal((await p.status()).running,false);assert.equal(calls.length,old);if(opts.draft)assert.equal(p.value,'keep');console.log('PASS no rollover: '+label)}
 p=page(1001,'/c/full',{alerts:[FULL],delay:true});await p.start();await p.stop();p.release();await flush();assert.equal(p.nav,null);assert.equal((await p.status()).running,false);console.log('PASS Stop while handoff pending');
 p=page(1002,'/c/full',{alerts:[FULL],delay:true});await p.start();p.addAlert(USAGE);p.release();await flush();assert.equal(p.nav,null);assert.match((await p.status()).status,/Usage limit/);console.log('PASS late usage limit');
 p=page(1003,'/c/full?temporary-chat=true',{alerts:[FULL]});await p.start();await flush();assert.match(p.nav,/^\/\?temporary-chat=true#/);console.log('PASS temporary chat preserved');
 console.log('All VM checks passed. No live service or browser navigation.');
})().catch(e=>{console.error(e);process.exitCode=1});
