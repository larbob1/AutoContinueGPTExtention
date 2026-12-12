(() => {
  // A DOM node is not proof that the controller is alive. Prevent duplicate
  // controllers in this document's extension world, but replace orphaned panels.
  if (globalThis.__autoContinueController) return;
  document.getElementById('auto-continue-v8')?.remove();
  const followup = 'great lets continue';
  const api = globalThis.browser || globalThis.chrome;
  async function sendSettings(message) {
    const result = await api.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || 'Settings response unavailable');
    return result.value;
  }
  const markerKey = 'auto-continue-v83-run';
  const stopKey = 'auto-continue-explicit-stop-v1';
  let runEpoch = null, runCommand = false, stopPending = false, stopWriting = false, stopRevision = 0;
  function stoppedHere() {
    try { return sessionStorage.getItem(stopKey) === String(tabId); } catch (_) { return false; }
  }
  function setStoppedHere(stopped) {
    try {
      if (stopped) sessionStorage.setItem(stopKey,String(tabId));
      else sessionStorage.removeItem(stopKey);
    } catch (_) {}
  }
  function checkpointRun(next) {
    if (!runEpoch || !enabled || startupStopped) return;
    const epoch = runEpoch;
    const checkpoint = {tabId,path:next.path,updated:next.updated,count:next.count,
      watchdogAt:next.watchdogAt,serviceHold:!!next.serviceHold,serviceHoldPath:next.serviceHoldPath||null};
    void sendSettings({type:'tab-run-checkpoint',tabId,epoch,checkpoint})
      .then(result => {
        if (runEpoch === epoch && !startupStopped && result.run?.armed === false) {
          startupStopped = true; enabled = false; runEpoch = null; setStoppedHere(true);
          try { clearMarker(); } catch (_) {}
          show('Off');
        }
      }).catch(()=>{});
  }
  let presets = [], libraryRevision = -1;
  let selectedPreset = 'custom', dirty = false, startupStopped = false;
  let startingPrompt = '', prompt = followup, settingsReady = false, savingPrompt = false, rolledAt = 0, noticeAt = 0, handoff = null;
  const canonicalPath = p => p.replace(/\/+$/, '') || '/';
  const chatPath = p => /^\/(?:c|uc)\/[^/]+$/.test(canonicalPath(p));
  const routeKind = p => canonicalPath(p) === '/' ? 'home' : chatPath(p) ? 'chat' : 'other';
  let timings = AutoContinueTiming.defaults();
  const ms = key => timings[key] * 1000;
  const duration = key => timings[key] + ' seconds';
  // A first submission can have several router updates before its URL stabilizes.
  function routeAllowed(run, from, to, now, working, user) {
    from = canonicalPath(from); to = canonicalPath(to);
    if (from === to) return true;
    if (!run?.starter || !['submitted','accepted'].includes(run.stage) || run.userBaseline?.n !== 0 || run.baseline?.n !== 0) return false;
    const sameAcceptedUser = !!run.acceptedUser?.id && user?.id === run.acceptedUser.id;
    const acceptedConflict = run.stage === 'accepted' && !!run.acceptedUser?.id && !!user?.id && !sameAcceptedUser;
    if (acceptedConflict) return false;
    if (from === '/' && chatPath(to)) return true;
    if (sameAcceptedUser && chatPath(from) && (chatPath(to) || to === '/')) return true;
    return (run.stage === 'submitted' || sameAcceptedUser) && Number.isFinite(run.sentAt) && now >= run.sentAt && now - run.sentAt <= ms('routeGrace') &&
      chatPath(from) && (chatPath(to) || to === '/') && (working || run.generationSeen === true);
  }
  let readyEditor = null, readySince = null, fullSince = null, insertedAt = 0, navigateAt = 0, insertedBaseline = null, draftVerifiedSince = null, draftProblem = null, liveInserted = false, observedDraft = null;
  // Absolute deadlines survive reloads and delayed background-tab polling.
  const watchdogDue = (run, now) => Number.isFinite(run?.watchdogAt) && now >= run.watchdogAt;
  let insertRetryAt = 0, routeHoldSince = null, lastWarningAt = 0;
  let tabId = null, log = [], lastBusy = false;
  const logKey = 'auto-continue-v83-diagnostics';
  const normalize = t => clean(t || '').replace(/\s+/g,' ');
  function digest(t) { let h = 2166136261; for (const c of normalize(t)) h = Math.imul(h ^ c.codePointAt(0),16777619); return (h >>> 0).toString(16); }
  const signature = t => ({id:t.id || '', n:t.n, hash:digest(t.text)});
  const differs = (old,t) => !old || (old.id && t.id && old.id !== t.id) || old.n !== t.n || old.hash !== digest(t.text);
  // Stable IDs beat transient DOM counts and formatting; missing nodes are unknown.
  function sameTurn(old,t) {
    if (!old) return false;
    if (old.id && t.id) return old.id === t.id;
    return old.n === t.n && old.hash === digest(t.text);
  }
  function advanced(old,t) {
    if (!old || !t.e) return false;
    if (old.id && t.id) return old.id !== t.id;
    return t.n > old.n;
  }
  function matchesPrompt(t, expected) { return !!t.e && typeof expected === 'string' && !!expected && (normalize(t.text) === expected || normalize(t.alternate) === expected); }
  function follows(a,u) { return !!a.e && !!u.e && (typeof u.e.compareDocumentPosition !== 'function' || !!(u.e.compareDocumentPosition(a.e) & 4)); }
  function record(s) {
    log.push(`${new Date().toISOString()} ${s}`); log = log.slice(-100);
    try { sessionStorage.setItem(logKey,JSON.stringify({tabId,log})); } catch (_) {}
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
  // Rich editors may replace their DOM node or normalize spaces and line endings.
  // Compare the entire rendered prompt, never a prefix, filename, or preset label.
  function sameDraft(e, expected) {
    return !!e && !!normalize(expected) && normalize(draftVal(e)) === normalize(expected);
  }
  function beginInserted(e, a, u, now) {
    if (!enabled || !handoff || !['opening','watch'].includes(handoff.stage)) return false;
    draft = e; insertedAt = now; draftVerifiedSince = now; draftProblem = null; liveInserted = true; observedDraft = normalize(prompt);
    insertedBaseline = {a:signature(a),u:signature(u)};
    phase = 'inserted'; deadline = now + ms('sendReady');
    const starter = handoff?.stage === 'opening';
    saveMarker({stage:'prepared',path,count,starter,expected:normalize(prompt),baseline:insertedBaseline.a,userBaseline:insertedBaseline.u,acceptedUser:null,sentAt:null});
    return true;
  }
  function checkDraft(e, now) {
    const actual = normalize(draftVal(e));
    const mismatch = !!actual && !sameDraft(e,prompt);
    const liveStarter = liveInserted && handoff?.stage === 'prepared' && handoff.starter === true;
    // Never knowingly submit another saved agent's prompt, even in relaxed mode.
    // Shared template headings are not evidence of a different agent.
    const otherPreset = mismatch && presets.some(p => {
      const first = normalize(p.prompt.split('\n')[0]);
      const expectedFirst = normalize(prompt.split('\n')[0]);
      return normalize(p.prompt) === actual || (!!first && first !== expectedFirst && actual.startsWith(first + ' '));
    });
    const reason = !e ? 'composer unavailable' : hasAttachment(e) ? 'attachment present' : !actual ? 'composer temporarily empty' : otherPreset ? 'different agent preset' : mismatch && !liveStarter ? 'unverified draft' : '';
    if (reason) {
      if (reason !== draftProblem) record(`Draft verification: ${reason}; expectedChars=${clean(prompt).length}; actualChars=${draftVal(e).length}; editorReplaced=${!!e && e !== draft}`);
      draftProblem = reason; draftVerifiedSince = null;
      if (otherPreset) { pauseRecovery('Different agent preset detected; draft preserved',true); return false; }
      if (now >= deadline) { warnWait(now, `Composer still unverified: ${reason}; draft preserved`); return false; }
      show(`Waiting for composer verification: ${reason}`); return false;
    }
    if (e !== draft || draftVerifiedSince === null || observedDraft !== actual) {
      record(`Draft ready; chars=${draftVal(e).length}; relaxedStarter=${mismatch}; editorReplaced=${e !== draft}`);
      draft = e; draftVerifiedSince = now; observedDraft = actual;
    }
    draftProblem = null;
    return true;
  }
  function draftStatus(e) {
    return `Paused: existing draft (${draftVal(e).length} chars; ${e.id ? '#' + e.id : e.tagName.toLowerCase()})`;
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
  // Repeated identical follow-ups can leave both visible turn identities stale.
  // An attributable live Send -> clear -> generation -> settle sequence is
  // evidence of acceptance, even when the DOM cannot expose a new turn.
  // No fallback on a restored legacy marker, a changed route, or a conflicting user.
  function completedFollowupCycle(r, {now, path, working, emptyComposer, settled, newUser, match, assistantVisible, errorVisible}) {
    const validTime = t => Number.isFinite(t) && t >= r.sentAt && t <= now;
    return !r.starter && r.expected === followup && chatPath(path) && r.submitPath === path &&
      Number.isFinite(r.sentAt) && r.baseline?.n > 0 && r.userBaseline?.n > 0 &&
      r.generationSeen === true && r.composerCleared === true && validTime(r.generationStartedAt) &&
      validTime(r.composerClearedAt) && validTime(r.generationEndedAt) &&
      r.generationStartedAt - r.sentAt <= ms('evidenceGrace') && r.composerClearedAt - r.sentAt <= ms('evidenceGrace') &&
      r.generationEndedAt > r.generationStartedAt && r.composerClearedAt <= r.generationEndedAt &&
      now - r.generationEndedAt >= ms('responseSettle') && !working && emptyComposer && settled &&
      (!newUser || match) && assistantVisible && !errorVisible;
  }
  function submissionErrorVisible() {
    // Only official UI error/status nodes, never arbitrary assistant prose.
    const pattern = /(?:something went wrong|error (?:generating|occurred|while generating|sending)|failed to (?:send|generate|load)|network error|unable to (?:send|generate)|try again|too many requests|rate limit|usage limit)/i;
    return [...document.querySelectorAll('[role="alert"], [role="status"], [data-testid*="error" i]')].some(n => visible(n) && !n.closest('nav, aside, form, [contenteditable="true"]') && pattern.test(val(n)));
  }
  const changed = (a,b) => !a || differs(signature(a),b);
  let enabled = false, count = 0, status = 'Off', phase = 'watch', last, before, path, quiet, deadline, sawBusy, draft, sendTime;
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
    const report = ['Auto Continue v8.15.0', `Status: ${status}; phase=${phase}; enabled=${enabled}; count=${count}; tab=${tabId}; preset=${selectedPreset}`, ...log].join('\n');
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
  function clearMarker() {
    handoff = null;
    sessionStorage.removeItem(markerKey);
  }
  function saveMarker(update) {
    const now = Date.now();
    const next = { watchdogAt:now + ms('watchdog'), ...handoff, ...update, tabId, runEpoch, updated:now };
    if (!Number.isFinite(next.watchdogAt)) next.watchdogAt = now + ms('watchdog');
    sessionStorage.setItem(markerKey, JSON.stringify(next));
    handoff = next;
    checkpointRun(next);
  }
  function readMarker() {
    try { return JSON.parse(sessionStorage.getItem(markerKey) || 'null'); } catch (_) { return null; }
  }
  function restore(run) {
    let pending = readMarker();
    if (!run?.armed) return;
    const cp = run.checkpoint;
    const missing = !pending || pending.tabId !== tabId || pending.runEpoch !== runEpoch;
    if (missing) {
      // Lost page state cannot justify a duplicate send. Recover conservatively
      // using the browser-owned lease and last known service-limit hold.
      enabled = true; count = Number(cp?.count)||0; handoff = null;
      if (cp?.serviceHold) handoff = {serviceHold:true,serviceHoldPath:cp.serviceHoldPath,path:cp.path};
      pauseRecovery('Page state unavailable; restoring armed run',true);
      if (cp && Number.isFinite(cp.watchdogAt) && cp.watchdogAt > Date.now())
        saveMarker({watchdogAt:cp.watchdogAt});
      return;
    }
    // A browser-owned service hold cannot be lost with an older page marker.
    if (cp?.serviceHold && cp.updated >= (pending.updated || 0)) {
      pending = {...pending,serviceHold:true,serviceHoldPath:cp.serviceHoldPath};
    }
    const current = canonicalPath(location.pathname);

    const retryNavigation = pending.stage === 'opening' && pending.recoveryFrom === current && current !== '/';
    // Never enable a duplicated tab or unrecognized saved state.
    if (pending.tabId !== tabId) {
      clearMarker(); show('Off: saved run ownership could not be verified'); return;
    }
    handoff = pending; enabled = true; count = Number(pending.count) || 0; path = pending.serviceHold ? pending.path : current;
    if (!['opening','prepared','submitted','accepted','watch','retry'].includes(pending.stage))
      return pauseRecovery('Unrecognized same-tab saved state; rebuilding safely',true);
    if (pending.stage === 'retry') {
      phase = 'retry';
      if (!Number.isFinite(pending.watchdogAt)) saveMarker({watchdogAt:Date.now() + ms('recoveryRetry')});
      show('Paused: '+(pending.retryReason || 'recovery pending')+'; retry armed'); return;
    }
    if (!Number.isFinite(pending.updated) || Date.now() - pending.updated > 24 * 60 * 60 * 1000)
      return pauseRecovery('Saved run is stale; rebuilding safely');
    if (typeof pending.path !== 'string' || (!retryNavigation && !routeAllowed(pending,pending.path,current,Date.now(),busy(),turn('user'))))
      return pauseRecovery('Conversation changed; waiting to recover safely',true);
    if ((pending.stage === 'opening' || pending.starter) && (typeof pending.starterText !== 'string' || !pending.starterText || pending.starterText !== startingPrompt || pending.starterPreset !== selectedPreset)) {
      return pauseRecovery('Saved rollover prompt does not match this tab',true);
    }
    handoff = pending; enabled = true; count = Number(pending.count) || 0;
    if (!Number.isFinite(pending.watchdogAt)) saveMarker({watchdogAt:Date.now() + ms(pending.recoveryPending ? 'recoveryRetry' : 'watchdog')});
    if (!retryNavigation && pending.path !== current) saveMarker({path:current});
    rolledAt = pending.rolledAt || 0; path = current; quiet = Date.now(); last = turn('assistant'); sawBusy = false; noticeAt = 0;
    if (retryNavigation) {
      phase = 'navigating'; navigateAt = pending.rolledAt || Date.now();
      show('New chat navigation pending; watchdog armed');
    } else if (pending.stage === 'opening') {
      readySince = null;
      if (!startingPrompt) return pauseRecovery('Starting prompt missing');
      phase = 'opening'; prompt = pending.starterText; deadline = Date.now() + ms('verify');
      show('New chat opened; preparing starting prompt');
    } else if (pending.stage === 'prepared') {
      prompt = pending.starter ? pending.starterText : followup;
      if (pending.expected !== normalize(prompt) || !pending.baseline || !pending.userBaseline) return pauseRecovery('Prepared prompt identity could not be restored',true);
      insertedBaseline = {a:pending.baseline,u:pending.userBaseline};
      phase = 'inserted'; draft = null; draftVerifiedSince = null; draftProblem = null; liveInserted = false; observedDraft = null;
      deadline = Date.now() + ms('sendReady');
      show('Restored prepared draft; verifying before Send');
    } else if (pending.stage === 'watch') {
      phase = 'watch'; prompt = followup; show('Restored active run; checking response');
    } else {
      phase = 'recover'; prompt = followup; deadline = Date.now() + ms('verify');
      sendTime = pending.sentAt || Date.now();
      show('Restoring submitted message; checking conversation');
    }
  }
  async function initializeSettings() {
    try {
      const [result,library,timingResult,runResult] = await Promise.all([sendSettings({type:'tab-prompt-get'}),sendSettings({type:'preset-list'}),sendSettings({type:'tab-timing-get'}),sendSettings({type:'tab-run-get'})]);
      renderLibrary(library);
      tabId = result.tabId;
      if (!Number.isInteger(tabId)) throw new Error('Missing browser tab ID');
      try { const old = JSON.parse(sessionStorage.getItem(logKey) || 'null'); if (old?.tabId === tabId) log = old.log || []; } catch (_) {}
      startingPrompt = typeof result.value === 'string' ? result.value : '';
      selectedPreset = result.preset;
      if (timingResult.tabId !== tabId) throw new Error('Timing settings tab mismatch.');
      timings = AutoContinueTiming.validate(timingResult.timings);
      loadTimings(); loadTab();
      if (runResult.tabId !== tabId) throw new Error('Run tab mismatch.');
      let run = runResult.run;
      if (startupStopped || stoppedHere()) {
        startupStopped = true; enabled = false;
        await sendSettings({type:'tab-run-stop',tabId});
        clearMarker();
      } else {
        const legacy = readMarker();
        if (run === null && legacy?.tabId === tabId &&
            ['opening','prepared','submitted','accepted','watch','retry'].includes(legacy.stage)) {
          // Migrate an already-enabled same-tab run once. Never override a durable Stop.
          run = (await sendSettings({type:'tab-run-arm',tabId})).run;
          runEpoch = run.epoch;
          sessionStorage.setItem(markerKey,JSON.stringify({...legacy,runEpoch}));
        }
        runEpoch = run?.armed ? run.epoch : null;
        if (run?.armed) restore(run);
        else { enabled = false; clearMarker(); }
      }
      settingsReady = true; syncControls();
    } catch (err) {
      settingsReady = false;
      saved.textContent = 'Tab settings unavailable: ' + err.message;
      show('Waiting for tab settings; retry scheduled');
      setTimeout(initializeSettings,ms('insertRetry'));
    }
  }
  initializeSettings();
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
  function watchdog(now, e) {
    if (!watchdogDue(handoff,now)) return false;
    rollover(e, true);
    return true;
  }
  function rollover(e, recovery = false) {
    if (!settingsReady) return show('Loading new chat settings');
    if (savingPrompt) return show('Saving new chat settings');
    if (dirty) return pauseRecovery('Save the selected prompt before rollover');
    if (!startingPrompt.trim()) return pauseRecovery('Recovery needs a saved starting prompt');
    if (!recovery && handoff?.recoveryPending) return show('New chat still blocked; waiting for recovery watchdog');
    // Only discard a verified extension-owned draft; never discard user work.
    const currentDraft = normalize(draftVal(e));
    const ownedDraft = !!currentDraft && (
      (['prepared','submitted','accepted'].includes(handoff?.stage) && currentDraft === handoff.expected) ||
      (phase === 'retry' && !handoff?.protectDraft && handoff?.path === canonicalPath(location.pathname) &&
        currentDraft === handoff.retryOwnedDraft) ||
      (phase === 'navigating' && handoff?.recoveryFrom === canonicalPath(location.pathname) &&
        currentDraft === handoff.recoveryDraft));
    if (e && (hasAttachment(e) || (draftVal(e) && !ownedDraft))) {
      if (recovery) {
        saveMarker({watchdogAt:Date.now() + ms('recoveryRetry')});
        return show('Watchdog deferred: existing draft or attachment preserved');
      }
      return pauseRecovery('Chat full: existing draft or attachment preserved',true);
    }
    try {
      const next = new URL('/', location.origin);
      if (new URLSearchParams(location.search).get('temporary-chat') === 'true') next.searchParams.set('temporary-chat','true');
      const now = Date.now();
      rolledAt = now;
      saveMarker({rolledAt:now, watchdogAt:now + ms('recoveryRetry'), recoveryPending:true,
        recoveryFrom:canonicalPath(location.pathname), recoveryDraft:ownedDraft ? currentDraft : null, protectDraft:false,retryOwnedDraft:null,count, stage:'opening', path:'/', starter:false,
        starterText:startingPrompt, starterPreset:selectedPreset, expected:null, baseline:null,
        userBaseline:null, sentAt:null, acceptedUser:null, observedExpected:null,
        generationSeen:false, generationStartedAt:null, generationEndedAt:null,
        composerCleared:false, composerClearedAt:null, confirmation:null, watchdogProgress:null});
      phase = 'navigating'; navigateAt = now;
      show(recovery ? 'Watchdog: inactivity deadline reached; opening new chat' : 'Chat full; opening a new chat');
      location.assign(next.href);
    } catch (err) {
      if (phase === 'navigating' && handoff?.recoveryPending) {
        show('New chat navigation failed; retry in ' + duration('recoveryRetry'));
      } else pauseRecovery('Could not save new chat recovery state: ' + err.message);
    }
  }
  function show(s) {
    if (status !== s) record(`${phase}: ${s}`);
    status = s; info.textContent = s + (count ? ` · ${count} sent` : ''); toggle.textContent = enabled ? 'Stop' : 'Enable'; syncControls();
  }
  // Short timeouts keep checking; the watchdog opens a fresh conversation, never reclicks Send.
  function warnWait(now, message) {
    if (now - lastWarningAt >= 60000) { record('Still waiting: ' + message); lastWarningAt = now; }
    show('Paused: ' + message);
  }
  // A fault is not an instruction to disable. Park the run without submitting
  // anything, then recheck on the configured recovery interval.
  function pauseRecovery(reason, protectDraft = false) {
    if (!enabled) return;
    phase = 'retry';
    const now = Date.now();
    const retryAt = handoff?.stage === 'retry' && Number.isFinite(handoff.watchdogAt) && handoff.watchdogAt > now
      ? handoff.watchdogAt : now + ms('recoveryRetry');
    const current = canonicalPath(location.pathname);
    const protectedDraft = protectDraft || !!handoff?.protectDraft;
    const ownedDraft = !protectedDraft && handoff?.path === current &&
      (handoff.stage === 'prepared' || handoff.stage === 'submitted' || handoff.stage === 'accepted')
      ? handoff.expected : (!protectedDraft && handoff?.stage === 'retry' && handoff.path === current ? handoff.retryOwnedDraft : null);
    const next = {stage:'retry',path:handoff?.serviceHold ? handoff.path : current,count,retryReason:reason,
      protectDraft:protectedDraft,retryOwnedDraft:ownedDraft || null,
      watchdogAt:retryAt,starter:false,starterText:null,starterPreset:null,expected:null,
      baseline:null,userBaseline:null,acceptedUser:null,recoveryFrom:null,recoveryDraft:null};
    // Keep an in-memory deadline even when session storage is temporarily failing.
    try { saveMarker(next); } catch (_) { handoff = {...handoff,...next,tabId,runEpoch,updated:now}; checkpointRun(handoff); }
    show('Paused: '+reason+'; retry armed');
  }
  function retryPaused(now,e,working,a) {
    // New visible response text delays recovery even during a long generation.
    if (working && a?.e && a.text && !submissionErrorVisible() &&
        (!handoff?.watchdogProgress || differs(handoff.watchdogProgress,a))) {
      saveMarker({watchdogAt:now + ms('recoveryRetry'),watchdogProgress:signature(a)});
    }
    if (!watchdogDue(handoff,now)) return;
    const draftText = normalize(draftVal(e));
    const ownDraft = !handoff?.protectDraft && handoff?.path === canonicalPath(location.pathname) &&
      !!draftText && draftText === handoff.retryOwnedDraft;
    // Manual intervention requires a visible, idle, empty editor. Automatic
    // faults can recover from a missing editor or a stale generation indicator.
    if (!startingPrompt.trim() || (e && hasAttachment(e)) || (draftText && !ownDraft) ||
        (handoff?.protectDraft && (!e || working))) {
      saveMarker({watchdogAt:now + ms('recoveryRetry')});
      return show('Paused: waiting for safe recovery (composer, draft, active response, or missing prompt); retry armed');
    }
    rollover(e,true);
  }
  async function persistStop() {
    if (!stopPending || stopWriting || !Number.isInteger(tabId)) return;
    stopWriting = true;
    try { await sendSettings({type:'tab-run-stop',tabId}); stopPending = false; }
    catch (_) { /* retry during polling, without resuming work */ }
    finally { stopWriting = false; syncControls(); }
  }
  function stop(s = 'Off') {
    stopRevision++; startupStopped = true; enabled = false; runEpoch = null; stopPending = true;
    setStoppedHere(true); try { clearMarker(); } catch (_) {}
    show(s); void persistStop();
  }
  async function arm() {
    if (enabled || runCommand || stopPending) return;
    if (!settingsReady) return show('Wait for tab settings to load');
    if (savingPrompt || dirty || savingTimings || timingDirty) return show('Save this tab’s prompt and timing settings before enabling');
    const current = canonicalPath(location.pathname);
    // On the new-chat home, use the same verified starter pipeline as rollover.
    // Existing conversations resume instead of receiving a duplicate onboarding prompt.
    if (current === '/' && !startingPrompt.trim()) return show('Save a starting prompt or select a saved preset before enabling a new chat');
    const requestedAt = stopRevision;
    runCommand = true; syncControls();
    try {
      const result = await sendSettings({type:'tab-run-arm',tabId});
      if (result.tabId !== tabId || !result.run?.armed) throw new Error('Could not acquire run lease.');
      if (stopRevision !== requestedAt) { stopPending = true; await persistStop(); return; }
      runEpoch = result.run.epoch; setStoppedHere(false); startupStopped = false;
      const e = editor();
      if (canonicalPath(location.pathname) !== current) {
        enabled = true; count = 0; clearMarker();
        return pauseRecovery('Conversation changed while enabling',true);
      }
      if (current === '/' && e && (draftVal(e) || hasAttachment(e))) {
        startupStopped = false; enabled = true; count = 0; clearMarker();
        return pauseRecovery('Existing draft or attachment preserved',true);
      }
      startupStopped = false; routeHoldSince = null; insertRetryAt = lastWarningAt = 0; readySince = fullSince = null; readyEditor = null; clearMarker(); enabled = true; prompt = followup; rolledAt = 0; noticeAt = 0; count = 0; path = current; phase = 'watch'; last = turn('assistant'); quiet = Date.now(); sawBusy = busy(); draft = null;
      if (current === '/') {
        phase = 'opening'; prompt = startingPrompt; deadline = Date.now() + ms('verify');
        saveMarker({stage:'opening',path,count,rolledAt,starterText:startingPrompt,starterPreset:selectedPreset,expected:null,baseline:null,userBaseline:null,sentAt:null});
        show('Enabled; preparing this tab’s starting prompt');
      } else {
        saveMarker({stage:'watch',path,count,rolledAt,watchdogProgress:signature(last)}); show('Looking for a finished response');
      }
    } catch (err) {
      if (stopRevision !== requestedAt) { stopPending = true; await persistStop(); }
      else if (runEpoch) { enabled = true; pauseRecovery('Could not enable: ' + err.message); }
      else show('Could not enable; retrying settings connection');
    } finally { runCommand = false; syncControls(); }
  }
  toggle.addEventListener('click', () => { if (!runCommand) enabled ? stop() : void arm(); });
  // Firefox can emit a trusted beforeinput during our synchronous execCommand.
  // Scope the exception to this exact editor and operation, not a time window.
  let insertingEditor = null;
  function isOwnInsertionEvent(event) {
    return !!insertingEditor && event.type === 'beforeinput' &&
      event.inputType === 'insertText' &&
      (event.target === insertingEditor || insertingEditor.contains(event.target));
  }
  function insert(e) {
    if (!enabled || insertingEditor || draftVal(e) || hasAttachment(e)) return false;
    insertingEditor = e;
    try {
      return insertIntoEditor(e);
    } finally {
      insertingEditor = null;
    }
  }
  function insertIntoEditor(e) {
    e.focus();
    if (!enabled || phase === 'retry' || document.activeElement !== e || draftVal(e) || hasAttachment(e)) return false;
    if (e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement) {
      const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(e,prompt);
      e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:prompt}));
      e.dispatchEvent(new Event('change',{bubbles:true}));
    } else {
      // Replace empty editor scaffolding, not user-entered content.
      const selection = e.ownerDocument.getSelection();
      if (selection && !draftVal(e)) {
        const range = e.ownerDocument.createRange(); range.selectNodeContents(e);
        selection.removeAllRanges(); selection.addRange(range);
      }
      if (!enabled || phase === 'retry') return false;
      document.execCommand('insertText',false,prompt);
    }
    // A controlled editor may update asynchronously. The inserted phase verifies the full draft.
    return true;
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
  function attachmentTurn(u) {
    if (!u.e) return false;
    // Some UI versions expose a file card; others expose only its filename.
    return /^pasted text(?:\s*\([^)]*\))?\.txt$/i.test(normalize(u.text)) ||
      !!(u.e.querySelector?.('[data-testid*="attachment" i], [data-testid*="file-preview" i]') && /pasted text[^\n]*\.txt/i.test(u.text));
  }
  function tick() {
    if (!enabled || !settingsReady) return;
    const now = Date.now(), a = turn('assistant'), u = turn('user'), e = editor(), working = busy();
    const current = canonicalPath(location.pathname);
    // Service/account limits always take precedence over recovery.
    const checkedNotice = now - noticeAt >= ms('poll');
    const limit = checkedNotice ? notice() : '';
    if (checkedNotice) noticeAt = now;
    if (limit === 'usage') {
      // Keep the same conversation and do not submit or navigate around limits.
      if (!handoff?.serviceHold) {
        const hold = {serviceHold:true,serviceHoldPath:current};
        try { saveMarker(hold); } catch (_) { handoff = {...handoff,...hold}; }
      }
      return show('Paused: usage or rate limit reached; waiting for service availability');
    }
    if (handoff?.serviceHold) {
      if (!checkedNotice) return;
      // A missing composer or a changed route is not evidence the limit cleared.
      if (!e || current !== (handoff.serviceHoldPath || handoff.path) || working || submissionErrorVisible())
        return show('Paused: waiting for service availability');
      // Resume the same state only after the notice clears; never trigger an immediate rollover.
      saveMarker({serviceHold:false,serviceHoldPath:null,watchdogAt:now + ms(handoff.stage === 'retry' ? 'recoveryRetry' : 'watchdog')});
      return show('Service notice cleared; monitoring current conversation');
    }
    if (phase === 'retry') {
      if (checkedNotice) retryPaused(now,e,working,a);
      return;
    }
    if (phase === 'navigating') {
      if (current !== '/' && current !== handoff?.recoveryFrom) return pauseRecovery('Conversation changed',true);
      if (checkedNotice && watchdog(now,e)) return;
      if (now - navigateAt > ms('verify')) warnWait(now,'new chat navigation pending; watchdog will retry');
      return;
    }
    if (current !== path) {
      if (!routeAllowed(handoff,path,current,now,working,u)) {
        // During a starter redirect, the accepted user can temporarily vanish.
        // Do not adopt a new path without evidence; do not send while held.
        const provisional = handoff?.starter && ['submitted','accepted'].includes(handoff.stage) && (chatPath(current) || current === '/') && (chatPath(path) || path === '/') && !u.e;
        if (provisional) {
          routeHoldSince ??= now;
          if (checkedNotice && watchdog(now,e)) return;
          return warnWait(now,'starter route settling; waiting for conversation identity');
        }
        record(`Unexpected route: ${routeKind(path)} -> ${routeKind(current)}; stage=${handoff?.stage}; starter=${!!handoff?.starter}`);
        return pauseRecovery('Conversation changed',true);
      }
      const previous = routeKind(path);
      path = current; saveMarker({path});
      record(`Starter route updated: ${previous} -> ${routeKind(current)}`); quiet = now;
    }
    routeHoldSince = null;
    if (handoff && now - handoff.updated >= 60000) saveMarker({});
    // Visible new assistant text is progress, even during a long generation.
    // A disappearing DOM node or a busy indicator alone is not progress.
    if (['watch','submitted','accepted'].includes(handoff?.stage) && a.e && a.text && !submissionErrorVisible() && (!last?.e || (a.id && last.id && a.id !== last.id) ||
        normalize(a.text) !== normalize(last.text))) {
      if (!handoff?.watchdogProgress || differs(handoff.watchdogProgress,a)) {
        saveMarker({watchdogAt:now + ms('watchdog'),watchdogProgress:signature(a)});
      }
    }
    if (checkedNotice && watchdog(now,e)) return;
    if (checkedNotice) {
      if (limit === 'full' && handoff?.recoveryPending) { fullSince ??= now; return show('New chat still blocked; waiting for recovery watchdog'); }
      if (limit === 'full' && !working && handoff?.stage !== 'opening' && !(handoff?.starter && handoff.stage === 'prepared') && !(handoff?.starter && ['submitted','accepted'].includes(handoff.stage) && path === '/')) {
        if (fullSince === null) fullSince = now;
        if (now - fullSince >= ms('fullChatSettle')) return rollover(e);
        return show('Chat full; waiting ' + duration('fullChatSettle') + ' before opening a new chat');
      }
      fullSince = null;
    }
    if (fullSince !== null) return; // Do not send while a limit notice is settling.
    if (changed(last,a)) { last = a; quiet = now; }
    if (lastBusy !== working) { lastBusy = working; quiet = now; record(working ? 'Generation detected' : 'Generation ended'); }
    if (phase === 'opening') {
      if (working || !e || a.e || u.e || draftVal(e) || hasAttachment(e)) {
        readySince = null; readyEditor = null;
        if (now > deadline) return warnWait(now,'waiting for empty new-chat composer');
        return show('Waiting for empty new-chat composer');
      }
      if (readySince === null || readyEditor !== e) { readyEditor = e; readySince = now; }
      if (now - readySince < ms('newChatSettle')) return show('New chat settling (' + duration('newChatSettle') + ')');
      if (now < insertRetryAt) return;
      const inserted = insert(e);
      if (!enabled || phase === 'retry') return; // Do not recreate a parked run.
      if (!inserted) { insertRetryAt = now + ms('insertRetry'); return warnWait(now,'composer not focused; will recheck in ' + duration('insertRetry')); }
      saveMarker({recoveryDraft:null,recoveryFrom:null});
      if (beginInserted(editor() || e,a,u,now)) show('Starting prompt entered; finding Send');
      return;
    }
    if (['recover','confirm','await'].includes(phase)) {
      const run = handoff;
      if (!run || !['submitted','accepted'].includes(run.stage)) return pauseRecovery('Missing submitted-message state');
      const recovered = phase === 'recover';
      const emptyComposer = !!e && !draftVal(e) && !hasAttachment(e);
      const observation = {};
      if (emptyComposer && !run.composerCleared) { observation.composerCleared = true; observation.composerClearedAt = now; }
      if (working && !run.generationSeen) { observation.generationSeen = true; observation.generationStartedAt = now; }
      if (working && run.generationEndedAt) observation.generationEndedAt = null;
      if (!working && run.generationSeen && !run.generationEndedAt) observation.generationEndedAt = now;
      if (Object.keys(observation).length) saveMarker(observation);
      const r = handoff;
      const accepted = r.stage === 'accepted';
      const match = matchesPrompt(u,r.expected) || (r.starter === true && matchesPrompt(u,r.observedExpected));
      const newUser = !!u.e && !sameTurn(r.userBaseline,u) && (advanced(r.userBaseline,u) || differs(r.userBaseline,u));
      const emptyBaseline = r.userBaseline?.n === 0 && r.baseline?.n === 0;
      const starterTurn = r.starter && r.starterText?.length >= 4000 && emptyBaseline && newUser && u.n === 1 && chatPath(path) && attachmentTurn(u);
      // Do not treat a re-render of an existing assistant message as a new reply.
      const strongAssistant = advanced(r.baseline,a);
      const fresh = !!a.e && !!a.text && (strongAssistant || (!sameTurn(r.baseline,a) && newUser && r.generationSeen)) &&
        !(r.baseline?.id && a.id && r.baseline.id === a.id) && (!newUser || follows(a,u));
      const settled = !working && now - quiet >= ms('responseSettle');
      // When ChatGPT hides or reformats the user turn, require independent evidence
      // of our submission: composer cleared, observed generation, and a fresh settled reply.
      const cycle = r.generationSeen && r.generationEndedAt && r.composerCleared && emptyComposer && fresh && settled && now - r.generationEndedAt >= ms('responseSettle');
      // Polling in a background tab can miss the entire busy cycle. A new user
      // turn AND new assistant identity, in order, are independent evidence.
      const structural = advanced(r.userBaseline,u) && strongAssistant && follows(a,u) && emptyComposer && settled;
      const direct = (match && newUser) || starterTurn;
      const fallback = completedFollowupCycle(r,{now,path,working,emptyComposer,settled,newUser,match,assistantVisible:!!a.e && !!a.text,errorVisible:submissionErrorVisible()});
      const confirmation = direct ? 'user-turn' : cycle ? 'generation-cycle' : structural ? 'new-turn-pair' : 'settled-followup-cycle';
      if (!accepted && (direct || cycle || structural || fallback)) {
        count++;
        saveMarker({stage:'accepted',path,count,acceptedUser:direct ? signature(u) : null,confirmation});
        phase = 'await'; prompt = followup;
        record(`Submission confirmed by ${confirmation}`);
        show(recovered ? 'Message recovered; waiting for reply' : 'Message accepted; waiting for reply');
      }
      if (handoff.stage === 'accepted') {
        phase = 'await'; prompt = followup;
        const stored = handoff.acceptedUser;
        // Different stable message IDs indicate a new user submission, not a text-format change.
        if (stored?.id && u.id && stored.id !== u.id && !match && !starterTurn) return pauseRecovery('A different user message appeared',true);
        if ((fresh || fallback) && settled && emptyComposer) {
          if (handoff.starter && path === '/' && new URLSearchParams(location.search).get('temporary-chat') !== 'true') {
            if (now - handoff.sentAt > ms('watchdog')) return warnWait(now,'new conversation URL not assigned; reply preserved');
            return show('Reply complete; waiting for new conversation URL');
          }
          phase = 'watch'; saveMarker({stage:'watch',path,count,starter:false,starterText:null,starterPreset:null,acceptedUser:null,
            recoveryPending:false,recoveryFrom:null,recoveryDraft:null,watchdogAt:now + ms('watchdog'),watchdogProgress:signature(a),
            completedAssistant:signature(a),completedUser:signature(u)});
          show('Reply complete; preparing follow-up');
          return; // Next polling tick starts the next draft, never the same confirmation tick.
        }
        if (!working && now - Math.max(handoff.sentAt || now,handoff.generationEndedAt || 0) > ms('watchdog')) return warnWait(now,'waiting for a completed new response; no message resent');
        return show(working ? 'Generating; waiting for completion' : fresh ? 'Response settling (' + duration('responseSettle') + ')' : 'Waiting for next assistant response');
      }
      if (working) return show('Generation active; verifying submitted message');
      const verifyUntil = Math.max(deadline || 0, (handoff.generationEndedAt || 0) + ms('verify'));
      if (now > verifyUntil) {
        if (now - lastWarningAt >= 60000) record(`Confirmation evidence: generation=${!!r.generationSeen}; ended=${!!r.generationEndedAt}; cleared=${!!r.composerCleared}; emptyNow=${emptyComposer}; userVisible=${!!u.e}; userChanged=${newUser}; userMatch=${match}; assistantVisible=${!!a.e}; assistantFresh=${fresh}; settled=${settled}; fallback=${fallback}; generationStartRecorded=${!!r.generationStartedAt}; clearTimeRecorded=${!!r.composerClearedAt}`);
        return warnWait(now,'send not verified yet; no duplicate sent; will keep checking');
      }
      return show('Waiting to verify submitted message');
    }
    if (working) {
      if (phase === 'inserted') { draftVerifiedSince = null; return show('Paused: another response is active; draft preserved'); }
      quiet = now; show('Generating; waiting for completion'); return;
    }
    if (phase === 'inserted') {
      if (!sameTurn(insertedBaseline?.a,a) || !sameTurn(insertedBaseline?.u,u)) {
        draftVerifiedSince = null;
        return warnWait(now,'conversation baseline changed or temporarily hidden; draft preserved');
      }
      if (!checkDraft(e,now)) return;
      if (now - draftVerifiedSince < ms('beforeSend')) return show('Prompt entered; waiting ' + duration('beforeSend') + ' before Send');
      const b = send(e);
      if (b) {
        before = { assistant: a, user: u }; phase = 'confirm'; deadline = now + ms('verify'); sendTime = now;
        const isStarter = handoff?.stage === 'prepared' && handoff.starter === true;
        if (isStarter && (a.e || u.e || path !== '/' || prompt !== handoff.starterText || prompt !== startingPrompt || handoff.starterPreset !== selectedPreset)) return pauseRecovery('New chat or starter identity changed',true);
        saveMarker({stage:'submitted', path, count, sentAt:now, starter:isStarter, acceptedUser:null, expected:normalize(prompt), observedExpected:isStarter ? observedDraft : null, baseline:signature(a), userBaseline:signature(u), submitPath:path, generationSeen:false,generationStartedAt:null,generationEndedAt:null,composerCleared:false,composerClearedAt:null,confirmation:null});
        show(isStarter ? 'Submitting starting prompt' : 'Submitting follow-up'); b.click();
      } else if (now > deadline) warnWait(now,'Send button not ready; draft preserved');
      else show('Waiting for Send button');
      return;
    }
    if (!e) return show('Message box not found');
    if (!a.e || !a.text) return show('Waiting for an assistant response');
    if (now - quiet < ms('responseSettle')) return show('Response settling (' + duration('responseSettle') + ')');
    if (u.e && !follows(a,u) && !(handoff?.completedAssistant && sameTurn(handoff.completedAssistant,a) && sameTurn(handoff.completedUser,u))) return show('Waiting for assistant reply to latest message');
    if (draftVal(e)) return show(draftStatus(e));
    if (hasAttachment(e)) return show('Paused: attachment present');
    if (now < insertRetryAt) return;
    const inserted = insert(e);
    if (!enabled || phase === 'retry') return;
    if (!inserted) { insertRetryAt = now + ms('insertRetry'); return warnWait(now,'composer not focused; will recheck in ' + duration('insertRetry')); }
    if (beginInserted(editor() || e,a,u,now)) show('Prompt entered; finding Send');
  }
  for (const type of ['beforeinput','paste','drop','cut']) {
    document.addEventListener(type, event => {
      if (!enabled || !event.isTrusted || isOwnInsertionEvent(event)) return;
      const e = editor();
      if (e && (event.target === e || e.contains(event.target))) pauseRecovery('Manual composer edit; draft preserved',true);
    },true);
  }
  document.addEventListener('click', e => {
    if (!enabled || !e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest(STOP)) return stop('Stopped manually');
    if (e.target.closest(SEND)) return pauseRecovery('Manual send; waiting for safe recovery',true);
    if (['confirm','recover','await'].includes(phase) && e.target.closest('button[data-testid*="regenerate" i], button[aria-label*="regenerate" i], button[aria-label*="try again" i], button[aria-label*="retry" i], button[data-testid*="retry" i]')) return pauseRecovery('Manual retry or regeneration',true);
    const link = e.target.closest('a[href]');
    if (link) {
      const url = new URL(link.href,location.href);
      if (url.origin === location.origin && (chatPath(url.pathname) || canonicalPath(url.pathname) === '/') && canonicalPath(url.pathname) !== path) pauseRecovery('Manual conversation navigation',true);
    }
  },true);
  function poll() {
    try { ensurePanel(); } catch (_) { /* UI recovery must not interrupt automation. */ }
    if (stopPending) void persistStop();
    try { tick(); }
    catch(e) { try { pauseRecovery('Error: ' + e.message); } catch (_) {} }
    finally { setTimeout(poll,ms('poll')); }
  }
  setTimeout(poll,ms('poll'));
  api?.runtime?.onMessage.addListener((m,_sender,reply) => {
    if (m.type === 'continue-health') { reply({alive:true}); return; }
    const snapshot = () => ({enabled,count,status,ready:settingsReady && !runCommand && !stopPending && !savingPrompt && !dirty && !savingTimings && !timingDirty});
    if (m.type === 'continue-start') { void arm().then(()=>reply(snapshot())); return true; }
    if (m.type === 'continue-stop') stop();
    else if (m.type !== 'continue-status') return;
    reply(snapshot());
  });
  globalThis.__autoContinueController = true;
})();
