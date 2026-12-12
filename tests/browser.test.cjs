// Real extension and browser APIs; synthetic local page, no ChatGPT account or network calls.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'autocontinue-e2e-'));
const extension=path.join(tmp,'extension');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
const zip=path.join(root,'dist','AutoContinue-'+manifest.version+'-chromium.zip');
execFileSync('python3',['-m','zipfile','-e',zip,extension]);
const fixture="<!doctype html><html><head><title>Offline chat fixture</title><style>#prompt-textarea{min-height:35px;border:1px solid #777} [hidden]{display:none!important}</style></head><body><main><div id=\"turns\"></div><div id=\"failure\" role=\"alert\" hidden></div><form data-chatgpt-composer><div id=\"prompt-textarea\" role=\"textbox\" contenteditable=\"true\"></div><button type=\"button\" data-testid=\"send-button\">Send</button><button type=\"button\" data-testid=\"stop-button\" hidden>Stop generating</button></form></main><script>\n  const q=s=>document.querySelector(s), editor=q('#prompt-textarea');\n  const read=k=>JSON.parse(sessionStorage.getItem(k)||'[]');\n  const write=(k,v)=>sessionStorage.setItem(k,JSON.stringify(v));\n  let index=0;\n  function add(role,text) {\n    const el=document.createElement('div');\n    el.dataset.messageAuthorRole=role;\n    el.dataset.messageId='fixture-'+role+'-'+(++index);\n    el.textContent=text;q('#turns').append(el);return el;\n  }\n  if(location.pathname!=='/') {add('user','Initial question');add('assistant','Initial answer');}\n  if(location.pathname==='/') write('homes',[...read('homes'),Date.now()]);\n  q('[data-testid=\"send-button\"]').addEventListener('click',()=>{\n    const message=editor.innerText.trim();\n    write('attempts',[...read('attempts'),message]);\n    const remaining=Number(sessionStorage.getItem('failures')||0);\n    if(remaining>0) {\n      sessionStorage.setItem('failures',String(remaining-1));\n      q('#failure').textContent='Failed to send. Please try again.';\n      q('#failure').hidden=false;return;\n    }\n    q('#failure').hidden=true;editor.textContent='';\n    write('received',[...read('received'),message]);\n    add('user',message);\n    if(location.pathname==='/')history.pushState({},'','/c/recovered');\n    const stop=q('[data-testid=\"stop-button\"]');stop.hidden=false;\n    const send=q('[data-testid=\"send-button\"]');send.disabled=true;\n    const reply=add('assistant','Working');reply.dataset.isStreaming='true';\n    setTimeout(()=>{reply.textContent='Finished response '+index;delete reply.dataset.isStreaming;stop.hidden=true;send.disabled=false;},1300);\n  });\n</script></body></html>";
(async()=>{
  let context;
  try {
    context=await chromium.launchPersistentContext(path.join(tmp,'profile'),{
      channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]
    });
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:20000});
    const page=context.pages()[0]||await context.newPage();
    page.on('pageerror',e=>console.error('Fixture page error:',e.message));
    await context.route('https://chatgpt.com/**',route=>route.fulfill({status:200,contentType:'text/html',body:fixture}));
    const tabId=await worker.evaluate(async()=>{
      const tabs=await chrome.tabs.query({active:true,currentWindow:true});
      if(tabs.length!==1)throw Error('Expected one active test tab');
      return tabs[0].id;
    });
    const timing={watchdog:60,recoveryRetry:60,responseSettle:1,newChatSettle:1,beforeSend:1,fullChatSettle:1,sendReady:5,verify:5,insertRetry:1,routeGrace:5,evidenceGrace:5,poll:1};
    await worker.evaluate(async({tabId,timing})=>chrome.storage.session.set({['timings:v1:tab:'+tabId]:timing}),{tabId,timing});
    const waitFor=(fn,arg,timeout=25000)=>page.waitForFunction(fn,arg,{timeout});
    const panel=page.locator('#auto-continue-v8');
    const runButton=()=>panel.locator('button').first();
    await page.goto('https://chatgpt.com/c/fixture');
    await panel.waitFor({state:'visible',timeout:20000});
    await waitFor(()=>document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('#saved')?.textContent.includes('No prompt saved'));
    assert.equal(await runButton().innerText(),'Enable');
    await panel.getByText('New chat settings',{exact:true}).click();
    await panel.locator('textarea').first().fill('Offline fixture starter');
    await panel.getByRole('button',{name:'Save to this tab',exact:true}).click();
    await waitFor(()=>document.querySelector('#auto-continue-v8').shadowRoot.querySelector('#saved').textContent.includes('Assigned'));
    await panel.getByText('New chat settings',{exact:true}).click();
    await runButton().click();
    await waitFor(()=>JSON.parse(sessionStorage.getItem('received')||'[]').length>=2);
    const first=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('received')));
    assert.deepEqual(first.slice(0,2),['great lets continue','great lets continue']);
    await page.evaluate(()=>document.querySelector('#auto-continue-v8').remove());
    await panel.waitFor({state:'visible',timeout:5000});
    assert.equal(await runButton().innerText(),'Stop');
    await page.evaluate(()=>sessionStorage.setItem('failures','2'));
    await waitFor(()=>JSON.parse(sessionStorage.getItem('received')||'[]').includes('Offline fixture starter'),undefined,35000);
    const result=await page.evaluate(()=>({attempts:JSON.parse(sessionStorage.getItem('attempts')),received:JSON.parse(sessionStorage.getItem('received')),homes:JSON.parse(sessionStorage.getItem('homes'))}));
    const starterIndex=result.attempts.indexOf('Offline fixture starter');
    assert(starterIndex>=4,'expected two initial continuations and two failed attempts');
    assert.deepEqual(result.attempts.slice(starterIndex-2,starterIndex),['great lets continue','great lets continue']);
    assert.equal(result.attempts.length-result.received.length,2,'unexpected duplicated or missing sends');
    assert(result.homes.length>=1,'no real new-chat navigation');
    await waitFor(()=>{const r=JSON.parse(sessionStorage.getItem('received')||'[]');return r.indexOf('Offline fixture starter')>=0&&r.at(-1)==='great lets continue';});
    await page.evaluate(()=>{
      const e=document.querySelector('#failure');e.textContent='Too many requests';e.hidden=false;
    });
    await waitFor(()=>document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent.includes('service usage limit'));
    const frozen=await page.evaluate(()=>sessionStorage.getItem('attempts'));
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('attempts')),frozen);
    assert.equal(await runButton().innerText(),'Stop');
    await runButton().click();
    await waitFor(()=>/^Off(?: · \d+ sent)?$/.test(document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent||''));
    assert.equal(await runButton().innerText(),'Enable');
    // Verify the persisted Stop, not just the status label, before reloading.
    const stopDeadline=Date.now()+10000;
    while(true){
      const lease=await worker.evaluate(async id=>(await chrome.storage.session.get('armedRun:v1:tab:'+id))['armedRun:v1:tab:'+id],tabId);
      if(lease?.armed===false)break;
      assert(Date.now()<stopDeadline,'Stop was not persisted');
      await page.waitForTimeout(100);
    }
    await page.reload();
    await waitFor(()=>document.querySelector('#auto-continue-v8')?.shadowRoot?.querySelector('p')?.textContent==='Off');
    assert.equal(await runButton().innerText(),'Enable');
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('attempts')),frozen);
    console.log('PASS packaged Chromium: automatic panel, real rich-text insertion, repeated sends, two failures, actual same-tab navigation, saved starter, continued follow-up, service hold, durable Stop');
  }finally{
    if(context)await context.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
