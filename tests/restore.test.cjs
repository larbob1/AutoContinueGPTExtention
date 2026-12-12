const fs=require('node:fs');
const path=require('node:path');
function testRestore(source) {
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const a=source.indexOf('  function restore(run)'),b=source.indexOf('  async function initializeSettings()',a);
  assert(a>=0&&b>a,'restore implementation missing');
  const harness=new Function('run','pending',`
    let enabled=false,count=0,handoff=null,phase='watch',runEpoch=run.epoch,tabId=11,status='';
    const Date={now:()=>1000},location={pathname:'/c/test'},canonicalPath=p=>p;
    const readMarker=()=>pending,ms=()=>1200000;
    const pauseRecovery=(reason,protectDraft)=>{phase='retry';handoff={...handoff,stage:'retry',protectDraft,retryReason:reason,watchdogAt:Date.now()+ms()};};
    const saveMarker=update=>{handoff={...handoff,...update};};
    const show=s=>{status=s;};
    `+source.slice(a,b)+`
    restore(run);
    return {enabled,count,handoff,phase,status};
  `);
  const cp={tabId:11,path:'/c/test',updated:500,count:7,watchdogAt:200000,serviceHold:true,serviceHoldPath:'/c/test'};
  const run={armed:true,epoch:'new',checkpoint:cp};
  const absent=harness(run,null);
  assert(absent.enabled&&absent.phase==='retry'&&absent.count===7,'missing page state disabled run');
  assert(absent.handoff.serviceHold&&absent.handoff.serviceHoldPath==='/c/test','service hold lost');
  assert(absent.handoff.watchdogAt===200000&&absent.handoff.protectDraft,'safe retry deadline lost');
  const stale=harness(run,{tabId:11,runEpoch:'old',stage:'watch'});
  assert(stale.enabled&&stale.phase==='retry','stale marker not recovered');
  const foreign=harness(run,{tabId:12,runEpoch:'new',stage:'watch'});
  assert(foreign.enabled&&foreign.phase==='retry','foreign marker not ignored');
  const off=harness({armed:false,epoch:null},null);
  assert(!off.enabled&&off.handoff===null,'explicit stop revived');
  const valid=harness(run,{tabId:11,runEpoch:'new',stage:'retry',path:'/c/test',updated:200,watchdogAt:200000,count:7});
  assert(valid.enabled&&valid.handoff.serviceHold,'newer background hold not restored');
  return ['lost page state recovers','service hold preserved','deadline and drafts protected','stale marker ignored','foreign marker ignored','explicit stop respected','newer background hold restored'];
}
const results=testRestore(fs.readFileSync(path.join(__dirname,'..','content.js'),'utf8'));
for(const name of results)console.log('PASS '+name);
console.log(results.length+' restore checks passed');
