const assert=require('node:assert/strict');
require('../timings.js');
require('../engine.js');
const E=AutoContinueEngine;
const t=AutoContinueTiming.validate({...AutoContinueTiming.defaults(),watchdog:60,recoveryRetry:60,responseSettle:1,newChatSettle:1,beforeSend:1,fullChatSettle:1,sendReady:5,verify:5,insertRetry:1,routeGrace:5,evidenceGrace:5,poll:1});
const starter='My agent starting prompt';
const turn=(key,text)=>({key,hash:E.hash(text)});
const initial=()=>({page:'p1',path:'/c/one',home:false,chat:true,supported:true,temporary:false,editor:true,draftHash:'',attachment:false,busy:false,user:turn('u1','hello'),assistant:turn('a1','answer'),afterUser:true,limit:'',error:false,sendReady:true,manual:false});
function harness(overrides={}) {
  let s={...initial(),...overrides},now=0,r=E.fresh(s,t,now);
  return {step(dt=1000,patch={}){now+=dt;s={...s,...patch};const d=E.decide(r,s,t,now,starter);r=d.state;return d;},get state(){return r;},get snapshot(){return s;},get now(){return now;},reload(){r=E.restore({state:r},s,t,now);}};
}
const actions=[];
const test=(name,fn)=>{fn();actions.push(name);console.log('PASS '+name);};
const F=E.hash(E.FOLLOWUP);
function sent(h) {
  assert.equal(h.step().action.type,'insert');
  assert.equal(h.step(1000,{draftHash:F}).action.type,'send');
}
test('normal send, new assistant response, continue',()=>{
  const h=harness();sent(h);
  assert.equal(h.step(1000,{draftHash:'',busy:true,user:turn('u2',E.FOLLOWUP),afterUser:false}).action,null);
  assert.equal(h.state.count,1);
  h.step(1000,{busy:false,assistant:turn('a2','new answer'),afterUser:true});
  assert.equal(h.step().state.stage,'wait');
  assert.equal(h.step().action.type,'insert');
});
test('two confirmed send failures: retry once then new chat',()=>{
  const h=harness();sent(h);
  assert.equal(h.step(1000,{error:true}).state.stage,'prepare');
  assert.equal(h.step().action.type,'send');
  assert.equal(h.step().action.type,'new');
  assert.equal(h.state.stage,'recover');
  assert.equal(h.state.count,0);
});
test('unconfirmed submission never gets a second Send',()=>{
  const h=harness();sent(h);
  assert.equal(h.step(5000,{draftHash:''}).action,null);
  assert.equal(h.step(10000,{error:true}).action,null);
  assert.equal(h.step(60000).action.type,'new');
});
test('failed new chat retries after configured interval',()=>{
  const h=harness();sent(h);
  h.step(1000,{error:true});h.step();h.step();
  assert.equal(h.step(59000).action,null);
  assert.equal(h.step(1000).action.type,'new');
  assert.equal(h.step(60000).action.type,'new');
});
test('successful new chat uses starting prompt',()=>{
  const h=harness();sent(h);
  h.step(1000,{error:true});h.step();h.step();
  const reset={path:'/',page:'p2',home:true,chat:false,user:turn('',''),assistant:turn('',''),afterUser:false,draftHash:'',error:false};
  assert.equal(h.step(1000,reset).state.stage,'wait');
  const d=h.step();assert.equal(d.action.type,'insert');assert.equal(d.action.starter,true);
  assert.equal(h.step(1000,{draftHash:E.hash(starter)}).action.type,'send');
});
test('service limit blocks Send and new chat across reload',()=>{
  const h=harness();sent(h);
  assert.equal(h.step(1000,{limit:'usage',error:true}).action,null);
  h.reload();
  assert.equal(h.step(120000).action,null);
  assert.equal(h.state.serviceHold,true);
  assert.equal(h.step(1000,{limit:'',error:false}).action,null);
  assert.equal(h.step(59000).action,null);
});
test('manual draft and attachments never overwritten or discarded',()=>{
  for(const p of [{draftHash:E.hash('my unsent draft')},{attachment:true}]){
    const h=harness(p);assert.equal(h.step(61000).action,null);
    assert.equal(h.step(61000).action,null);
  }
});
test('streaming output extends watchdog',()=>{
  const h=harness({busy:true});
  for(let i=0;i<5;i++)assert.equal(h.step(59000,{assistant:turn('a1','streaming '+i)}).action,null);
});
test('restored verify does not duplicate a send',()=>{
  const h=harness();sent(h);h.reload();
  assert.equal(h.step(1000).action,null);
});
test('full conversation opens new chat only after settling',()=>{
  const h=harness();
  assert.equal(h.step(1000,{limit:'full'}).action,null);
  assert.equal(h.step().action.type,'new');
});
test('manual edit invalidates owned draft',()=>{
  const h=harness();assert.equal(h.step().action.type,'insert');
  assert.equal(h.step(1000,{draftHash:F,manual:true}).action,null);
  assert.equal(h.step(61000,{manual:false}).action,null);
});
test('starter redirects into conversation without resending',()=>{
  const h=harness({home:true,chat:false,path:'/',user:turn('',''),assistant:turn('',''),afterUser:false});
  assert.equal(h.step().action.starter,true);
  assert.equal(h.step(1000,{draftHash:E.hash(starter)}).action.type,'send');
  assert.equal(h.step(1000,{path:'/c/new',home:false,chat:true,draftHash:'',busy:true,user:turn('u1',starter)}).action,null);
  assert.equal(h.state.count,1);
  h.step(1000,{busy:false,assistant:turn('a1','new answer'),afterUser:true});
  assert.equal(h.step().state.stage,'wait');
});
console.log(actions.length+' controller regression tests passed');
