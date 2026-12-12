// Run with: node tests/watchdog.test.cjs
const fs = require('node:fs');
const path = require('node:path');
function runWatchdogTests(source, defaults) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const section = (from,to) => {
    const i=source.indexOf(from), j=source.indexOf(to,i+from.length);
    assert(i>=0 && j>i,'Missing source section: '+from);
    return source.slice(i,j);
  };
  const code = section('  const watchdogDue','  let insertRetryAt') +
    section('  function saveMarker(', '  function restore(') +
    section('  function watchdog(', '  function show(') +
    section('  function pauseRecovery(', '  function stop(') +
    section('  function tick(', '  for (const type');
  const harness = new Function('config', `
    let clock=0, enabled=true, count=4, phase='watch', path='/c/old', rolledAt=0,
      navigateAt=0, noticeAt=0, quiet=0, lastBusy=false, fullSince=null,
      readySince=null, readyEditor=null, deadline=Infinity, routeHoldSince=null;
    let startingPrompt='Agent A', selectedPreset='custom', settingsReady=true,
      savingPrompt=false, dirty=false, tabId=17;
    let a={e:null,n:0,text:'',id:''}, u={e:null,n:0,text:'',id:''}, last=a;
    let e=null, working=false, limit='', error=false, navError=false;
    let status='', attempts=0, persisted=null;
    const Date={now:()=>clock};
    const sessionStorage={setItem:(_k,v)=>{persisted=JSON.parse(v);}};
    const markerKey='run';
    const location={pathname:path,origin:'https://chatgpt.com',search:'',
      assign:()=>{attempts++;if(navError)throw Error('navigation failed');}};
    const URL=class {constructor(p,o){this.href=o+p;this.searchParams={set(){}};}};
    const URLSearchParams=class {get(){return null;}};
    const canonicalPath=p=>p;
    const normalize=t=>(t||'').trim().replace(/\\s+/g,' ');
    const draftVal=e=>e?.text||'';
    const hasAttachment=e=>!!e?.attachment;
    const signature=t=>({id:t.id,n:t.n,hash:t.text});
    const differs=(old,t)=>old.id!==t.id||old.n!==t.n||old.hash!==t.text;
    const changed=(old,t)=>!old||differs(signature(old),t);
    const turn=role=>role==='assistant'?a:u;
    const editor=()=>e, busy=()=>working, notice=()=>limit,
      submissionErrorVisible=()=>error, routeAllowed=()=>false;
    const show=s=>{status=s;};
    const warnWait=(_n,s)=>show(s);
    const stop=s=>{enabled=false;handoff=null;show(s);};
    const record=()=>{};
    const timings={...config.defaults,...config.overrides};
    const ms=key=>timings[key]*1000, duration=key=>timings[key]+' seconds';
    let handoff=null, runEpoch='test-epoch';
    const checkpointRun=()=>{};
    `+code+`
    saveMarker({stage:'watch',path,count});
    const api={
      at(t){clock=t;tick();return api;},
      set(v){if('a' in v)a=v.a;if('e' in v)e=v.e;if('working' in v)working=v.working;
        if('limit' in v)limit=v.limit;if('navError' in v)navError=v.navError;
        if('enabled' in v)enabled=v.enabled;if('startingPrompt' in v)startingPrompt=v.startingPrompt;
        if('phase' in v)phase=v.phase;if('error' in v)error=v.error;
        if('route' in v)location.pathname=v.route;
        if('marker' in v)saveMarker(v.marker);return api;},
      pause(reason,protect=false){pauseRecovery(reason,protect);return api;},
      state(){return {attempts,status,enabled,phase,marker:persisted};}
    };return api;
  `);
  const T=1200000;
  let passed=0;
  function test(name,fn){fn();passed++;return name;}
  const results=[];
  results.push(test('No attempt before 20 minutes; retry at 20/40/60',()=>{
    const h=harness({defaults}); h.at(T-1000);assert(h.state().attempts===0,'early attempt');
    h.at(T);assert(h.state().attempts===1,'first attempt');
    h.at(2*T-1000);assert(h.state().attempts===1,'early retry');
    h.at(2*T);h.at(3*T);assert(h.state().attempts===3,'repeated attempts');
  }));
  results.push(test('Navigation failure stays armed and retains exact starter',()=>{
    const h=harness({defaults}).set({navError:true}).at(T);let s=h.state();
    assert(s.enabled&&s.marker.starterText==='Agent A'&&s.marker.starterPreset==='custom','starter not preserved');
    assert(s.marker.watchdogAt===2*T&&s.marker.count===4,'deadline/count lost');
    h.at(2*T);assert(h.state().attempts===2,'failed navigation did not retry');
  }));
  results.push(test('Manual stop disables recovery',()=>{
    const h=harness({defaults}).set({enabled:false}).at(T);
    assert(h.state().attempts===0,'stopped run navigated');
  }));
  results.push(test('Rate or usage limit stays armed without sending or navigating',()=>{
    const h=harness({defaults}).set({limit:'usage'}).at(T).at(3*T);
    assert(h.state().enabled&&h.state().marker.serviceHold&&h.state().attempts===0,'limit bypass');
    h.set({limit:'',e:{},route:'/c/other'}).at(4*T);
    assert(h.state().marker.serviceHold&&h.state().attempts===0,'route change bypassed service hold');
    h.set({route:'/c/old',error:true}).at(5*T);
    assert(h.state().marker.serviceHold&&h.state().attempts===0,'error bypassed service hold');
    h.set({error:false,e:null}).at(6*T);
    assert(h.state().marker.serviceHold&&h.state().attempts===0,'missing composer bypassed service hold');
    h.set({e:{}}).at(7*T);
    assert(h.state().enabled&&!h.state().marker.serviceHold&&h.state().attempts===0&&h.state().marker.watchdogAt===8*T,'service hold did not clear safely');
  }));
  results.push(test('Unknown drafts and attachments are preserved',()=>{
    for(const e of [{text:'my own draft'},{attachment:true}]){
      const h=harness({defaults}).set({e}).at(T);
      assert(h.state().attempts===0&&h.state().marker.watchdogAt===2*T,'unsafe recovery');
    }
  }));
  results.push(test('Verified extension draft remains recoverable after failed navigation',()=>{
    const h=harness({defaults}).set({e:{text:'great lets continue'},navError:true,marker:{stage:'submitted',expected:'great lets continue'}}).at(T);
    h.at(2*T);assert(h.state().attempts===2,'owned draft blocked retry');
  }));
  results.push(test('Visible response progress extends deadline',()=>{
    const h=harness({defaults}).set({working:true,a:{e:{},n:1,text:'new answer',id:'a1'}}).at(T-1000);
    assert(h.state().marker.watchdogAt===2*T-1000,'progress not recorded');
    h.at(T);assert(h.state().attempts===0,'interrupted progress');
    h.at(2*T);assert(h.state().attempts===1,'static generation never recovered');
  }));
  results.push(test('Error text does not extend deadline',()=>{
    const h=harness({defaults}).set({working:true,error:true,a:{e:{},n:1,text:'error',id:'a1'}}).at(T);
    assert(h.state().attempts===1,'error reset timeout');
  }));
  results.push(test('Missing starter stays armed rather than guessing',()=>{
    const h=harness({defaults}).set({startingPrompt:''}).at(T).at(2*T);
    assert(h.state().enabled&&h.state().phase==='retry'&&h.state().attempts===0,'missing starter ignored');
    h.set({startingPrompt:'Agent A'}).at(3*T);
    assert(h.state().attempts===1,'saved starter not retried');
  }));
  results.push(test('Persisted overdue deadline is honored after delayed polling',()=>{
    const h=harness({defaults}).set({marker:{watchdogAt:T}}).at(3*T);
    assert(h.state().attempts===1&&h.state().marker.watchdogAt===4*T,'overdue retry burst');
  }));
  results.push(test('Custom inactivity and retry timers are independent',()=>{
    const h=harness({defaults,overrides:{watchdog:120,recoveryRetry:300}}).at(119000);
    assert(h.state().attempts===0,'early custom attempt');
    h.at(120000);assert(h.state().attempts===1&&h.state().marker.watchdogAt===420000,'wrong custom retry');
    h.at(419000);assert(h.state().attempts===1,'early custom retry');
    h.at(420000);assert(h.state().attempts===2,'custom retry not triggered');
  }));
  results.push(test('Automatic fault retries without a composer and stays armed',()=>{
    const h=harness({defaults}).pause('Unexpected fault').at(T-1000);
    assert(h.state().enabled&&h.state().phase==='retry'&&h.state().attempts===0,'premature retry');
    h.at(T).at(2*T);
    assert(h.state().enabled&&h.state().attempts===2,'fault stopped retries');
  }));
  results.push(test('Manual draft is preserved and recovery resumes once safe',()=>{
    const h=harness({defaults}).pause('Manual edit',true).set({e:{text:'my draft'}}).at(T);
    assert(h.state().enabled&&h.state().attempts===0,'draft not protected');
    h.set({e:{},working:true}).at(2*T);
    assert(h.state().attempts===0,'active manual generation interrupted');
    h.set({working:false}).at(3*T);
    assert(h.state().attempts===1,'manual pause never recovered');
  }));
  results.push(test('Automatic fault retries verified extension-owned draft',()=>{
    const h=harness({defaults}).set({e:{text:'great lets continue'},marker:{stage:'prepared',expected:'great lets continue'}}).pause('Unexpected error').at(T);
    assert(h.state().attempts===1&&h.state().marker.recoveryDraft==='great lets continue','verified draft not recovered');
  }));
  results.push(test('A manual edit revokes automated draft ownership',()=>{
    const h=harness({defaults}).set({e:{text:'great lets continue'},marker:{stage:'prepared',expected:'great lets continue'}}).pause('Manual edit',true).at(T);
    assert(h.state().attempts===0&&h.state().marker.protectDraft,'manual draft discarded');
  }));
  results.push(test('Visible progress defers fault recovery',()=>{
    const h=harness({defaults}).pause('Unexpected error').set({working:true,a:{e:{},n:1,id:'a1',text:'progress'}}).at(T);
    assert(h.state().attempts===0&&h.state().marker.watchdogAt===2*T,'active progress interrupted');
    h.at(2*T);assert(h.state().attempts===1,'static generation not recovered');
  }));
  return {passed,results};
}
require('../timings.js');
const result = runWatchdogTests(fs.readFileSync(path.join(__dirname,'..','content.js'),'utf8'),AutoContinueTiming.defaults());
for (const name of result.results) console.log('PASS '+name);
console.log(result.passed+' watchdog tests passed');
