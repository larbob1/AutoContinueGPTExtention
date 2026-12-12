(() => {
  if (globalThis.__autoContinueController) return;
  const api=globalThis.browser||globalThis.chrome;
  const E=globalThis.AutoContinueEngine;
  if (!E) return;
  document.getElementById('auto-continue-v8')?.remove();
  let enabled=false,settingsReady=false,count=0,status='Loading settings',phase='wait';
  let run=null,runEpoch=null,runCommand=false,stopPending=false,stopRevision=0,stopWriting=false;
  let startingPrompt='',selectedPreset='custom',presets=[],libraryRevision=-1,dirty=false,savingPrompt=false;
  let tabId=null,log=[],timings=AutoContinueTiming.defaults(),manualVersion=0,handledManual=0,insertingEditor=null;
  const page=crypto.randomUUID(),logKey='auto-continue-v83-diagnostics',stopKey='auto-continue-explicit-stop-v1';
  const ms=k=>timings[k]*1000;
  const canonicalPath=p=>p.replace(/\/+$/,'')||'/';
  const chatPath=p=>/^\/(?:c|uc)\/[^/]+$/.test(canonicalPath(p));
  async function sendSettings(message) {
    let timer;
    try {
      const reply=await Promise.race([api.runtime.sendMessage(message),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Settings connection timed out')),10000);
      })]);
      if(!reply?.ok) throw Error(reply?.error||'Settings unavailable');
      return reply.value;
    } finally {clearTimeout(timer);}
  }
  function stoppedHere() {
    try{return sessionStorage.getItem(stopKey)===String(tabId);}catch(_){return false;}
  }
  function setStoppedHere(stopped) {
    try{if(stopped)sessionStorage.setItem(stopKey,String(tabId));else sessionStorage.removeItem(stopKey);}catch(_){}
  }
  function record(s) {
    log.push(new Date().toISOString()+' '+s);log=log.slice(-100);
    try{sessionStorage.setItem(logKey,JSON.stringify({tabId,log}));}catch(_){}
  }
  const EDIT = ['#prompt-textarea', '#mobile-composer-prompt', 'textarea[name="prompt-textarea"]', 'form[data-chatgpt-composer] .ProseMirror[contenteditable="true"]', 'form[data-chatgpt-composer] [contenteditable="true"]', 'form .ProseMirror[contenteditable="true"]', 'form [contenteditable="true"][role="textbox"]', 'form textarea', '[contenteditable="true"][role="textbox"]'];
  const STOP = 'button[data-testid="stop-button"], button[data-testid="stop-generating-button"], button[aria-label*="stop generating" i], button[aria-label*="stop streaming" i], button[aria-label="Stop response" i], form[data-chatgpt-composer] button[aria-label="Stop" i], #composer-submit-button[aria-label="Stop" i], #composer-submit-button[data-testid="stop-button"], button[aria-label="Stop generating response" i]';
  const SEND = 'button[data-testid="send-button"], button[aria-label="Send prompt" i], button[aria-label="Send message" i], button[aria-label="Send" i]';
  const visible = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const find = (s, root = document) => [...root.querySelectorAll(s)].find(visible);
  function editor() {
    // Selector priority matters: querySelectorAll on a joined list returns DOM order.
    for (const selector of EDIT) {
      for (const node of document.querySelectorAll(selector)) {
        const e = node.matches('textarea, input, [contenteditable="true"]') ? node : node.querySelector('[contenteditable="true"], textarea');
        if (!visible(e) || e.closest('[aria-hidden="true"], [hidden], [inert], [data-message-author-role], [data-conversation-role]') || e.disabled || e.readOnly || getComputedStyle(e).opacity === '0') continue;
        return e;
      }
    }
    return null;
  }
  const clean = text => text.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\u034F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\r\n/g,'\n').trim();
  function draftVal(e) {
    if (!e) return '';
    if (typeof e.value === 'string') return clean(e.value);
    // Empty rich-text editors often contain line breaks or invisible caret markers.
    return clean(e.innerText ?? e.textContent ?? '');
  }
  const val = e => (e?.value ?? e?.innerText ?? e?.textContent ?? '').trim();
  const busy = () => !!find(STOP) || !!find('.result-streaming, [data-is-streaming="true"], [data-streaming="true"]');
  const formOf = e => e?.closest('form') || e?.closest('[data-chatgpt-composer]');
  const usable = b => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.matches(STOP) && !/voice|dictat|stop|microphone|attach/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('data-testid') || ''));
  function send(e) {
    const f = formOf(e);
    return f ? [...f.querySelectorAll(SEND)].find(usable) || null : null;
  }
  function turn(role) {
    const selectors = [`[data-message-author-role="${role}"]`, `[data-conversation-role="${role}"]`, `article[data-turn="${role}"], section[data-turn="${role}"]`, `[data-chatgpt-search-unit-key$=":${role}"]`, `[data-turn="${role}"]`];
    // Query all supported variants together, in DOM order. The first selector
    // with a match may describe only older turns. Collapse nested wrappers.
    const all = [...document.querySelectorAll(selectors.join(','))].filter(visible);
    const set = new Set(all);
    const roots = all.filter(node => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) if (set.has(parent)) return false;
      return true;
    });
    const root = roots.at(-1);
    if (!root) return { e:null, n:0, text:'' };
    const e = root.querySelector(`[data-message-author-role="${role}"]`) || root;
    const core = role === 'user' ? (e.querySelector('.whitespace-pre-wrap, [data-message-content], .user-message-bubble') || e) : e;
    const id = e.getAttribute('data-message-id') || e.querySelector('[data-message-id]')?.getAttribute('data-message-id') || e.closest('[data-message-id]')?.getAttribute('data-message-id') || root.getAttribute('data-message-id') || '';
    return { e, n:roots.length, text:val(core), alternate:core.textContent || '', id };
  }
  function submissionErrorVisible() {
    // Only official UI error/status nodes, never arbitrary assistant prose.
    const pattern = /(?:something went wrong|error (?:generating|occurred|while generating|sending)|failed to (?:send|generate|load)|network error|unable to (?:send|generate)|try again|too many requests|rate limit|usage limit)/i;
    return [...document.querySelectorAll('[role="alert"], [role="status"], [data-testid*="error" i]')].some(n => visible(n) && !n.closest('nav, aside, form, [contenteditable="true"]') && pattern.test(val(n)));
  }
  const attachmentSelector = '[data-testid*="attachment" i], [data-testid*="file-preview" i], button[aria-label*="remove attachment" i], button[aria-label*="remove file" i]';
  function hasAttachment(e) {
    const f = formOf(e);
    if (!f) return false;
    return [...f.querySelectorAll(attachmentSelector)].some(n => {
      if (!visible(n)) return false;
      const label = n.getAttribute('aria-label') || '';
      if (/remove (?:attachment|file)/i.test(label)) return true;
      if (n.matches('button, input, [role="button"]')) return false;
      if (n.querySelector('button[aria-label*="remove attachment" i],button[aria-label*="remove file" i]')) return true;
      const id = n.getAttribute('data-testid') || '';
      return /file-preview|attachment-(?:card|preview|item|chip)/i.test(id) || /\.(?:txt|pdf|png|jpe?g|zip|docx|csv|json|md)\b/i.test(val(n));
    });
  }
  const author = '[data-message-author-role], [data-conversation-role], [data-turn], [data-chatgpt-search-unit-key]';
  const limitPattern = /^(?:you[’']ve reached the maximum (?:length|number of prompts allowed) for this conversation|you have reached the maximum (?:length|number of prompts allowed) for this conversation|(?:the |this )?conversation is too long|maximum conversation length reached|context (?:window|memory) full|chat memory full)(?:[.!:,\s]|$)/i;
  const usagePattern = /^(?:you[’']ve (?:reached|hit) (?:your |the )?(?:usage|rate|message|(?:free|plus|pro|go) plan|gpt[- ]?\d[^.]{0,40}?(?:usage|message)) limit|rate limit (?:reached|exceeded)|too many requests|usage limit (?:reached|exceeded)|you have reached your (?:usage|rate|message) limit|you[’']ve reached the limit for (?:gpt|your plan)|you[’']ve hit your limit for (?:gpt|your plan)|you[’']ve reached your free plan limit|you[’']ve reached your daily limit|you[’']ve reached your weekly limit)(?:[.!:,\s]|$)/i;
  function notice() {
    const nodes = document.querySelectorAll('[role="alert"], [role="status"], [data-testid*="error" i], [data-testid*="limit" i], main p, main div, main h2, main h3');
    let full = false;
    for (const n of nodes) {
      if (!visible(n) || n.closest('nav, aside, form, [contenteditable="true"]')) continue;
      const message = n.closest(author);
      const official = n.closest('[role="alert"], [role="status"], [data-testid*="error" i], [data-testid*="limit" i]');
      if (message && !official) continue;
      if (message && /user/.test([message.getAttribute('data-message-author-role'),message.getAttribute('data-conversation-role'),message.getAttribute('data-turn'),message.getAttribute('data-chatgpt-search-unit-key')].join(' '))) continue;
      if (n.children.length > 3) continue;
      const t = val(n).replace(/\s+/g,' ');
      if (!t || t.length > 350) continue;
      if (usagePattern.test(t)) return 'usage';
      if (limitPattern.test(t)) full = true;
    }
    return full ? 'full' : '';
  }
  const host = document.createElement('div'); host.id = 'auto-continue-v8';
  // Reattach the same host (and its existing listeners/state) after a page rerender.
  const panelStyles = Object.freeze({
    position:'fixed', right:'14px', top:'76px', 'z-index':'2147483647',
    display:'block', visibility:'visible', opacity:'1', 'pointer-events':'auto'
  });
  let observedRoot = null, panelObserver = null;
  function ensurePanel() {
    const root = document.documentElement;
    if (!root) return;
    if (root !== observedRoot) {
      observedRoot = root;
      if (panelObserver) {
        panelObserver.disconnect();
        panelObserver.observe(document,{childList:true});
        panelObserver.observe(root,{childList:true});
        panelObserver.observe(host,{attributes:true,attributeFilter:['hidden','style']});
      }
    }
    for (const [name,value] of Object.entries(panelStyles)) {
      if (host.style.getPropertyValue(name) !== value || host.style.getPropertyPriority(name) !== 'important')
        host.style.setProperty(name,value,'important');
    }
    if (host.hidden) host.hidden = false;
    if (host.parentNode !== root) root.append(host);
  }
  function startPanelMonitor() {
    panelObserver = new MutationObserver(() => {
      try { ensurePanel(); } catch (_) { /* The next poll retries. */ }
    });
    observedRoot = null;
    ensurePanel();
  }
  const shadow = host.attachShadow({mode:'open'});
  shadow.innerHTML = `<style>:host{all:initial}div{font:12px system-ui,sans-serif;background:#222;color:#fff;padding:9px 11px;border-radius:9px;box-shadow:0 2px 12px #0005;max-width:300px;max-height:calc(100vh - 100px);overflow:auto}button{font:inherit;border:0;border-radius:5px;padding:5px 10px;cursor:pointer;background:#fff;color:#222;margin-left:8px}p{margin:6px 0 0;overflow-wrap:anywhere}details{margin-top:7px}summary{cursor:pointer}select{box-sizing:border-box;width:100%;margin-top:6px;font:inherit;padding:5px}textarea{box-sizing:border-box;width:100%;min-width:230px;min-height:76px;margin-top:6px;font:inherit;color:#222;background:#fff;border-radius:4px;padding:5px;resize:vertical}input{box-sizing:border-box;width:100%;margin-top:6px;font:inherit;padding:5px;color:#222;background:#fff;border-radius:4px}button:disabled{opacity:.5;cursor:default}.actions{display:flex;gap:5px;flex-wrap:wrap;margin-top:6px}.actions button{margin:0}small{display:block;margin-top:4px;color:#ddd}</style><div><strong>Auto Continue</strong><button type="button">Enable</button><p role="status">Off</p><details><summary>New chat settings</summary><label>Saved agent presets<select id="preset"><option value="custom">Custom prompt</option></select></label><label>Preset name<input id="preset-name" maxlength="100" placeholder="Name your agent"></label><label>Starting prompt<textarea placeholder="Enter your agent’s starting prompt"></textarea></label><section class="actions"><button type="button" id="create" disabled>Save new preset</button><button type="button" id="update" disabled>Update preset</button><button type="button" id="delete" disabled>Delete preset</button></section><small id="library-status" role="status">Loading preset library…</small><section class="actions"><button type="button" id="save" disabled>Save to this tab</button><button type="button" id="revert" disabled>Restore tab prompt</button></section><small id="saved">Loading this tab’s settings…</small></details><details id="timing-settings"><summary>Timing settings</summary><small>All values are in seconds (1200 = 20 minutes). Stop AutoContinue before editing. Settings apply only to this tab.</small><section id="timing-fields"></section><section class="actions"><button type="button" id="timing-save" disabled>Save timings</button><button type="button" id="timing-reset" disabled>Reset defaults</button><button type="button" id="timing-revert" disabled>Discard edits</button></section><small id="timing-status" role="status">Loading timings…</small></details><details><summary>Diagnostics</summary><button type="button" id="copylog">Copy diagnostic log</button><textarea id="diagnostics" readonly aria-label="Diagnostic log"></textarea></details></div>`;
  startPanelMonitor();
  const toggle = shadow.querySelector('button'), info = shadow.querySelector('p');
  const input = shadow.querySelector('textarea'), saved = shadow.querySelector('#saved');
  const saveButton = shadow.querySelector('#save');
  const picker = shadow.querySelector('#preset');
  const name = shadow.querySelector('#preset-name');
  const createButton = shadow.querySelector('#create'), updateButton = shadow.querySelector('#update');
  const deleteButton = shadow.querySelector('#delete'), revertButton = shadow.querySelector('#revert');
  const libraryStatus = shadow.querySelector('#library-status');
  let timingDirty = false, savingTimings = false;
  const timingInputs = {};
  const timingSave = shadow.querySelector('#timing-save'), timingReset = shadow.querySelector('#timing-reset');
  const timingRevert = shadow.querySelector('#timing-revert'), timingStatus = shadow.querySelector('#timing-status');
  for (const [key,label,,min,max] of AutoContinueTiming.fields) {
    const wrapper = document.createElement('label');
    wrapper.style.display = 'block'; wrapper.style.marginTop = '6px';
    wrapper.textContent = label + ' (s)';
    const field = document.createElement('input');
    field.type = 'number'; field.min = min; field.max = max; field.step = '1'; field.required = true;
    field.value = timings[key]; field.disabled = true; timingInputs[key] = field;
    field.addEventListener('input', markTimingsDirty);
    wrapper.append(field); shadow.querySelector('#timing-fields').append(wrapper);
  }
  function loadTimings(values = timings) {
    for (const [key,field] of Object.entries(timingInputs)) field.value = values[key];
    markTimingsDirty();
  }
  function markTimingsDirty() {
    timingDirty = Object.entries(timingInputs).some(([key,field]) => field.valueAsNumber !== timings[key]);
    timingStatus.textContent = timingDirty ? 'Unsaved timing changes. Click Save timings.' : 'Saved for this tab.';
    syncControls();
  }
  timingReset.addEventListener('click', () => loadTimings(AutoContinueTiming.defaults()));
  timingRevert.addEventListener('click', () => loadTimings());
  timingSave.addEventListener('click', async () => {
    if (!settingsReady || enabled || savingTimings || !timingDirty) return;
    savingTimings = true; syncControls();
    try {
      const next = AutoContinueTiming.validate(Object.fromEntries(Object.entries(timingInputs).map(([key,field]) => [key,field.valueAsNumber])));
      const result = await sendSettings({type:'tab-timing-set',tabId,timings:next});
      if (result.tabId !== tabId) throw new Error('Timing settings tab mismatch.');
      timings = AutoContinueTiming.validate(result.timings);
      loadTimings(); record('Timing settings saved');
    } catch (err) { timingStatus.textContent = 'Could not save timings: ' + err.message; }
    finally { savingTimings = false; syncControls(); }
  });
  const selectedItem = () => presets.find(x => x.id === picker.value);
  function renderLibrary(library, preferred = picker.value) {
    if (!Array.isArray(library?.items) || !Number.isSafeInteger(library.revision) || library.revision < libraryRevision) return;
    const prior = selectedItem();
    libraryRevision = library.revision; presets = library.items;
    const next = presets.find(x => x.id === preferred);
    picker.replaceChildren();
    const custom = document.createElement('option'); custom.value = 'custom'; custom.textContent = 'Custom prompt'; picker.append(custom);
    for (const item of presets) {
      const option = document.createElement('option'); option.value = item.id; option.textContent = item.label; picker.append(option);
    }
    // Do not replace an edited or assigned prompt when another tab changes the library.
    const changedElsewhere = prior && preferred === prior.id && (!next || next.prompt !== prior.prompt || next.label !== prior.label);
    picker.value = next && !changedElsewhere ? next.id : 'custom';
    if (changedElsewhere) libraryStatus.textContent = 'Preset changed elsewhere. Your current text is preserved; reselect to load the new version.';
    else libraryStatus.textContent = presets.length ? `${presets.length} saved preset(s) · stored locally` : 'No saved presets yet.';
    if (settingsReady && !dirty) setSaved();
    syncControls();
  }
  function loadTab() {
    input.value = startingPrompt;
    const item = presets.find(x => x.id === selectedPreset && x.prompt === startingPrompt);
    picker.value = item ? item.id : 'custom'; name.value = item?.label || '';
    dirty = false; setSaved(); syncControls();
  }
  function markDirty() {
    dirty = input.value !== startingPrompt || (picker.value !== selectedPreset && picker.value !== 'custom');
    if (dirty) saved.textContent = 'Unsaved changes — click Save to this tab.'; else setSaved();
    syncControls();
  }
  picker.addEventListener('change', () => {
    if (enabled || savingPrompt || !settingsReady) return;
    const item = selectedItem();
    if (item) { input.value = item.prompt; name.value = item.label; }
    else { input.value = ''; name.value = ''; }
    markDirty();
  });
  input.addEventListener('input', () => { if (!enabled && !savingPrompt && settingsReady) markDirty(); });
  name.addEventListener('input', syncControls);
  revertButton.addEventListener('click', loadTab);
  async function modifyLibrary(type) {
    if (!settingsReady || enabled || savingPrompt) return;
    const item = selectedItem();
    if (type !== 'preset-create' && !item) return;
    if (type === 'preset-delete' && !window.confirm(`Delete preset "${item.label}"? Assigned tab prompts will be kept.`)) return;
    savingPrompt = true; syncControls();
    try {
      const result = await sendSettings({type,id:item?.id,expected:item,label:name.value,prompt:input.value});
      renderLibrary(result);
      if (result.item) {
        const current = presets.find(x => x.id === result.item.id && x.prompt === result.item.prompt && x.label === result.item.label);
        picker.value = current ? current.id : 'custom';
        name.value = result.item.label;
        libraryStatus.textContent = current ? 'Preset saved locally. Click Save to this tab to assign it.' : 'Preset saved, then changed elsewhere. Your current text is preserved.';
      } else { picker.value = 'custom'; name.value = ''; libraryStatus.textContent = 'Preset deleted. Assigned tab prompts were kept.'; }
      markDirty();
    } catch (err) { libraryStatus.textContent = 'Could not change preset: ' + err.message; }
    finally { savingPrompt = false; syncControls(); }
  }
  createButton.addEventListener('click', () => modifyLibrary('preset-create'));
  updateButton.addEventListener('click', () => modifyLibrary('preset-update'));
  deleteButton.addEventListener('click', () => modifyLibrary('preset-delete'));
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes['agentPresets:v1']?.newValue) renderLibrary(changes['agentPresets:v1'].newValue);
  });
  syncControls();
  const diagnostics = shadow.querySelector('#diagnostics');
  shadow.querySelector('#copylog').addEventListener('click', async () => {
    const report = ['Auto Continue v9.0.0', `Status: ${status}; phase=${phase}; enabled=${enabled}; count=${count}; tab=${tabId}; preset=${selectedPreset}`, ...log].join('\n');
    diagnostics.value = report;
    try { await navigator.clipboard.writeText(report); } catch (_) { diagnostics.focus(); diagnostics.select(); }
  });
  function setSaved() {
    const item = presets.find(x => x.id === selectedPreset && x.prompt === startingPrompt);
    saved.textContent = startingPrompt ? `Assigned to this tab: ${item ? item.label : 'Custom / saved snapshot'}.` : 'No prompt saved for this tab; required for new chats.';
  }
  saveButton.addEventListener('click', async () => {
    if (!settingsReady || enabled || savingPrompt || saveButton.disabled) return;
    savingPrompt = true; syncControls();
    try {
      const item = selectedItem();
      const value = input.value;
      const requestedPreset = item && item.prompt === value ? item.id : 'custom';
      const result = await sendSettings({type:'tab-prompt-set', tabId, value, preset:requestedPreset});
      if (result.tabId !== tabId || result.value !== value || result.preset !== requestedPreset) throw new Error('Saved prompt identity mismatch');
      startingPrompt = result.value; selectedPreset = result.preset; loadTab(); record(`Saved preset ${selectedPreset} for tab ${tabId}`);
    } catch (err) { saved.textContent = 'Could not save: ' + err.message; }
    finally { savingPrompt = false; syncControls(); }
  });
  function syncControls() {
    const locked = !settingsReady || enabled || savingPrompt || savingTimings || runCommand;
    for (const field of Object.values(timingInputs)) field.disabled = locked;
    timingSave.disabled = timingRevert.disabled = locked || !timingDirty;
    timingReset.disabled = locked;
    picker.disabled = input.disabled = name.disabled = saveButton.disabled = revertButton.disabled = locked;
    const valid = !!name.value.trim() && !!input.value.trim();
    createButton.disabled = locked || !valid;
    updateButton.disabled = locked || !valid || !selectedItem();
    deleteButton.disabled = locked || !selectedItem();
  }

  function snapshot() {
    const a=turn('assistant'),u=turn('user'),e=editor(),path=canonicalPath(location.pathname);
    const key=t=>t.e?(t.id||'index:'+t.n):'';
    return {path,page,home:path==='/',chat:chatPath(path),supported:path==='/'||chatPath(path),
      temporary:new URLSearchParams(location.search).get('temporary-chat')==='true',
      editor:!!e,draftHash:E.hash(draftVal(e)),attachment:hasAttachment(e),busy:busy(),
      assistant:{key:key(a),hash:E.hash(a.text)},user:{key:key(u),hash:E.hash(u.text)},
      afterUser:!!a.e&&(!u.e||!!(u.e.compareDocumentPosition(a.e)&4)),
      limit:notice(),error:submissionErrorVisible(),sendReady:!!send(e),manual:manualVersion!==handledManual};
  }
  function show(s) {
    if(status!==s)record(phase+': '+s);
    status=s;info.textContent=s+(count?' · '+count+' sent':'');toggle.textContent=enabled?'Stop':'Enable';
    syncControls();
  }
  async function checkpoint(state,epoch) {
    const result=await sendSettings({type:'tab-run-checkpoint',tabId,epoch,checkpoint:{
      tabId,path:state.path,updated:Date.now(),count:state.count,watchdogAt:state.deadline,
      serviceHold:state.serviceHold,serviceHoldPath:state.servicePath,state}});
    if(result.run?.armed===false&&runEpoch===epoch){enabled=false;run=null;runEpoch=null;setStoppedHere(true);show('Off');throw Error('Run stopped');}
    if(!result.run?.armed||result.run.epoch!==epoch)throw Error('Run state unavailable');
  }
  async function initializeSettings() {
    const revision=stopRevision;
    try {
      const [p,library,timing,r]=await Promise.all(['tab-prompt-get','preset-list','tab-timing-get','tab-run-get'].map(type=>sendSettings({type})));
      tabId=p.tabId;
      if(!Number.isInteger(tabId)||timing.tabId!==tabId||r.tabId!==tabId)throw Error('Tab settings mismatch');
      if(stopRevision!==revision||stoppedHere()) {
        enabled=false;stopPending=true;await persistStop();
      } else if(r.run?.armed) {
        runEpoch=r.run.epoch;enabled=true;
      } else {enabled=false;runEpoch=null;run=null;}
      startingPrompt=p.value||'';selectedPreset=p.preset||'custom';timings=AutoContinueTiming.validate(timing.timings);
      renderLibrary(library);loadTimings();loadTab();settingsReady=true;
      if(enabled) {
        run=E.restore(r.run.checkpoint,snapshot(),timings,Date.now());phase=run.stage;count=run.count;
        show('Enabled; restoring controller');
      } else show('Off');
    }catch(error){
      settingsReady=false;show('Waiting for settings: '+error.message);
      setTimeout(initializeSettings,ms('insertRetry'));
    }
  }
  async function persistStop() {
    if(!stopPending||stopWriting||!Number.isInteger(tabId))return;
    stopWriting=true;
    try{await sendSettings({type:'tab-run-stop',tabId});stopPending=false;}
    catch(_){}finally{stopWriting=false;}
  }
  function stop() {
    stopRevision++;enabled=false;run=null;runEpoch=null;stopPending=true;setStoppedHere(true);
    show('Off');void persistStop();
  }
  async function arm() {
    if(enabled||runCommand||stopPending||!settingsReady||savingPrompt||savingTimings||dirty||timingDirty)return;
    if(!startingPrompt.trim()&&canonicalPath(location.pathname)==='/')return show('Save a starting prompt first');
    const revision=stopRevision;runCommand=true;syncControls();
    try{
      const reply=await sendSettings({type:'tab-run-arm',tabId});
      if(stopRevision!==revision){stopPending=true;await persistStop();return;}
      if(!reply.run?.armed)throw Error('Enable not confirmed');
      runEpoch=reply.run.epoch;setStoppedHere(false);enabled=true;
      run=E.fresh(snapshot(),timings,Date.now());count=0;phase=run.stage;
      handledManual=manualVersion;await checkpoint(run,runEpoch);
      if(enabled&&stopRevision===revision)show('Enabled');
    }catch(error){show((enabled?'Enabled; retrying: ':'Enable not confirmed: ')+error.message);}
    finally{runCommand=false;syncControls();}
  }
  function insert(text,e) {
    if(!e||draftVal(e)||hasAttachment(e))return false;
    insertingEditor=e;
    try {
      e.focus();
      if(document.activeElement!==e||draftVal(e)||hasAttachment(e))return false;
      if(e instanceof HTMLTextAreaElement||e instanceof HTMLInputElement){
        const proto=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(e,text);
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));
      }else{
        const selection=e.ownerDocument.getSelection();
        if(selection){const range=e.ownerDocument.createRange();range.selectNodeContents(e);selection.removeAllRanges();selection.addRange(range);}
        document.execCommand('insertText',false,text);
      }
      return true;
    }finally{insertingEditor=null;}
  }
  async function tick() {
    if(stopPending)void persistStop();
    if(!enabled||!settingsReady||!runEpoch||runCommand)return;
    const epoch=runEpoch,revision=stopRevision,manual=manualVersion;
    const before=snapshot();
    if(!run)run=E.restore(null,before,timings,Date.now());
    const prior=run;
    const decision=E.decide(prior,before,timings,Date.now(),startingPrompt);
    if(JSON.stringify(prior)!==JSON.stringify(decision.state)||decision.action)await checkpoint(decision.state,epoch);
    if(!enabled||epoch!==runEpoch||revision!==stopRevision)return;
    if(manualVersion!==manual)return;
    run=decision.state;phase=run.stage;count=run.count;
    if(before.manual&&decision.status.startsWith('Manual interaction'))handledManual=manual;
    show(decision.status);
    if(!decision.action)return;
    const current=snapshot(),action=decision.action;
    // Re-read live DOM after the asynchronous checkpoint. Never act on stale
    // selectors, a new draft, a service notice, or an intervening manual edit.
    if(current.limit==='usage'||current.path!==before.path||current.manual!==before.manual||
      current.user.key!==before.user.key||current.user.hash!==before.user.hash||current.assistant.key!==before.assistant.key||current.busy!==before.busy||
      current.assistant.hash!==before.assistant.hash||current.draftHash!==before.draftHash||current.attachment)return;
    if(action.type==='new'){
      if(current.manual||(!startingPrompt.trim())||(current.draftHash&&current.draftHash!==prior.owned))return;
      const target=new URL('/',location.origin);
      if(current.temporary)target.searchParams.set('temporary-chat','true');
      location.assign(target.href);return;
    }
    if(current.busy||current.limit||!current.editor)return;
    const e=editor();
    if(action.type==='insert'){
      if(!current.draftHash)insert(action.starter?startingPrompt:E.FOLLOWUP,e);
    }else if(action.type==='send'){
      if(current.draftHash===action.expected){const b=send(e);if(b)b.click();}
    }
  }
  for(const type of ['beforeinput','paste','drop','cut']){
    document.addEventListener(type,event=>{
      if(!enabled||!event.isTrusted)return;
      if(insertingEditor&&event.type==='beforeinput'&&event.inputType==='insertText'&&
         (event.target===insertingEditor||insertingEditor.contains(event.target)))return;
      const e=editor();if(e&&(event.target===e||e.contains(event.target)))manualVersion++;
    },true);
  }
  document.addEventListener('click',event=>{
    if(!enabled||!event.isTrusted||!(event.target instanceof Element))return;
    if(event.target.closest(STOP)){stop();return;}
    if(event.target.closest(SEND)||event.target.closest('button[aria-label*="retry" i],button[aria-label*="regenerate" i]'))manualVersion++;
  },true);
  toggle.addEventListener('click',()=>{if(!runCommand)enabled?stop():void arm();});
  async function poll(){
    try{ensurePanel();}catch(_){}
    try{await tick();}
    catch(error){if(enabled)show('Enabled; retrying: '+error.message);}
    finally{setTimeout(poll,ms('poll'));}
  }
  api.runtime.onMessage.addListener((m,_sender,reply)=>{
    if(m.type==='continue-health'){try{ensurePanel();}catch(_){}reply({alive:true});return;}
    const state=()=>({enabled,count,status,ready:settingsReady&&!runCommand&&!stopPending&&!dirty&&!timingDirty&&!savingPrompt&&!savingTimings});
    if(m.type==='continue-start'){void arm().then(()=>reply(state()));return true;}
    if(m.type==='continue-stop')stop();else if(m.type!=='continue-status')return;
    reply(state());
  });
  globalThis.__autoContinueController=true;
  void initializeSettings();setTimeout(poll,ms('poll'));
})();
