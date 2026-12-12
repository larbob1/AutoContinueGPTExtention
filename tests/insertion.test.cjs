const fs=require('node:fs');
const path=require('node:path');
function runInsertionTests(source) {
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const section=(start,end)=>{const i=source.indexOf(start),j=source.indexOf(end,i+start.length);assert(i>=0&&j>i,'Missing '+start);return source.slice(i,j);};
  const code=section('  let insertingEditor = null;','  const attachmentSelector')+
    section('  function beginInserted(', '  function checkDraft(')+
    section('  function pauseRecovery(', '  function retryPaused(')+
    section("  for (const type of ['beforeinput'", "  document.addEventListener('click'");
  const harness=new Function('config',`
    let enabled=true, phase=config.phase||'opening', handoff={stage:phase,path:'/'}, count=0, path='/',
      prompt='Agent A starting prompt', draft, insertedAt, draftVerifiedSince, draftProblem,
      liveInserted, observedDraft, insertedBaseline, deadline, stops=0, writes=0, text='';
    const normalize=t=>t.trim();
    const signature=t=>({id:t.id||'',n:t.n||0,hash:t.text||''});
    const ms=()=>90000;
    const saveMarker=update=>{handoff={...handoff,...update};writes++;};
    const stop=()=>{stops++;enabled=false;handoff=null;};
    const tabId=17, location={pathname:'/'}, canonicalPath=p=>p, show=()=>{};
    const handlers={};
    class HTMLTextAreaElement {}
    class HTMLInputElement {}
    const child={};
    const e={contains:x=>x===child,focus(){document.activeElement=e;if(config.focusEdit) fire('paste',true,e);},ownerDocument:{getSelection:()=>null}};
    const draftVal=()=>text, hasAttachment=()=>!!config.attachment, editor=()=>e;
    function fire(type,isTrusted=true,target=e,inputType='insertText'){
      handlers[type]?.({type,isTrusted,target,inputType});
    }
    const document={activeElement:null,addEventListener(type,fn){handlers[type]=fn;},
      execCommand(){
        if(config.throwInsertion)throw Error('insertion error');
        if(config.manualEvent)fire(config.manualEvent,true,e,config.inputType||'insertText');
        else fire('beforeinput',true,config.child?child:e);
        if(enabled&&phase!=='retry')text=prompt;
      }};
    `+code+`
    return {
      insert:()=>insert(e),
      prepare:()=>beginInserted(e,{n:0},{n:0},100),
      fire:(type,target,inputType)=>fire(type,true,target||e,inputType),
      state:()=>({enabled,phase,handoff,stops,writes,text,guard:insertingEditor})
    };
  `);
  const results=[];
  function test(name,fn){fn();results.push(name);}
  test('Trusted self-insertion in starter stays enabled and prepares starter',()=>{
    const h=harness({});assert(h.insert(),'insert failed');assert(h.prepare(),'prepare failed');const s=h.state();
    assert(s.enabled&&s.stops===0&&s.phase==='inserted'&&s.handoff.starter===true&&s.handoff.expected==='Agent A starting prompt','starter identity lost');
  });
  test('Trusted self-insertion in follow-up stays enabled',()=>{
    const h=harness({phase:'watch',child:true});assert(h.insert()&&h.prepare(),'follow-up failed');assert(h.state().handoff.starter===false,'follow-up became starter');
  });
  test('Genuine edit immediately after insertion parks the run and revokes draft ownership',()=>{
    const h=harness({});h.insert();h.prepare();h.fire('beforeinput');const s=h.state();assert(s.enabled&&s.phase==='retry'&&s.handoff.protectDraft&&s.handoff.expected===null,'manual edit not protected');
  });
  test('Manual paste during insertion cannot recreate prepared marker',()=>{
    const h=harness({manualEvent:'paste'});h.insert();assert(!h.prepare(),'stopped run recreated');const s=h.state();assert(s.enabled&&s.phase==='retry'&&s.handoff.protectDraft&&s.writes===1,'parked marker overwritten');
  });
  test('Non-insertText trusted event during insertion parks the run',()=>{
    const h=harness({manualEvent:'beforeinput',inputType:'deleteContentBackward'});h.insert();assert(!h.prepare()&&h.state().enabled&&h.state().phase==='retry','delete ignored');
  });
  test('Guard is cleared if browser insertion throws',()=>{
    const h=harness({throwInsertion:true});try{h.insert();}catch(_){}assert(h.state().guard===null,'guard leaked');h.fire('beforeinput');assert(h.state().enabled&&h.state().phase==='retry','manual edit protection lost');
  });
  test('Focus-time manual edit stops before insertion',()=>{
    const h=harness({focusEdit:true});assert(!h.insert()&&!h.prepare()&&!h.state().text&&h.state().phase==='retry','focus pause ignored');
  });
  test('Existing attachment is preserved',()=>{
    const h=harness({attachment:true});assert(!h.insert()&&!h.state().text,'attachment overwritten');
  });
  return results;
}
const results=runInsertionTests(fs.readFileSync(path.join(__dirname,'..','content.js'),'utf8'));
for(const name of results) console.log('PASS '+name);
console.log(results.length+' insertion regression tests passed');
