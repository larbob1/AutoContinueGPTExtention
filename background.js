// The reusable library is local; assigned prompts are independent session snapshots.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const key = id => `startingPrompt:v83:tab:${id}`;
  const timingKey = id => `timings:v1:tab:${id}`;
  const runKey = id => `armedRun:v1:tab:${id}`;
  const libraryKey = 'agentPresets:v1';
  const types = ['tab-prompt-get','tab-prompt-set','tab-timing-get','tab-timing-set','tab-run-get','tab-run-arm','tab-run-stop','tab-run-checkpoint','preset-list','preset-create','preset-update','preset-delete'];
  let queue = Promise.resolve();
  async function readLibrary() {
    const raw = (await api.storage.local.get(libraryKey))[libraryKey];
    if (raw === undefined) return {revision:0, items:[]};
    if (!Number.isSafeInteger(raw?.revision) || !Array.isArray(raw.items)) throw new Error('Invalid preset library.');
    return raw;
  }
  const same = (a,b) => !!a && !!b && a.id === b.id && a.label === b.label && a.prompt === b.prompt;
  function handleMessage(message, sender) {
    if (!types.includes(message?.type)) return;
    const id = sender.tab?.id;
    if (!Number.isInteger(id) || id < 0 || sender.frameId !== 0)
      return Promise.reject(new Error('Settings require a top-level tab.'));
    const task = queue.then(async () => {
      if (message.type.startsWith('preset-')) {
        const library = await readLibrary();
        if (message.type === 'preset-list') return library;
        const items = library.items.slice();
        const index = items.findIndex(x => x.id === message.id);
        if (message.type !== 'preset-create' && !same(items[index],message.expected))
          throw new Error('Preset was changed or removed in another tab. Select it again.');
        let item = null;
        if (message.type === 'preset-delete') items.splice(index,1);
        else {
          const label = typeof message.label === 'string' ? message.label.trim() : '';
          const prompt = message.prompt;
          if (!label || label.length > 100 || typeof prompt !== 'string' || !prompt.trim())
            throw new Error('Enter a preset name (1–100 characters) and a nonempty prompt.');
          if (items.some((x,i) => x.label.toLowerCase() === label.toLowerCase() && (message.type === 'preset-create' || i !== index)))
            throw new Error('A preset with that name already exists.');
          item = {id:message.type === 'preset-create' ? crypto.randomUUID() : items[index].id, label, prompt};
          if (message.type === 'preset-create') items.push(item); else items[index] = item;
        }
        const next = {revision:library.revision+1, items};
        await api.storage.local.set({[libraryKey]:next});
        return {...next, item};
      }
      const store = api.storage.session;
      if (!store) throw new Error('Browser session storage unavailable.');
      if (message.type.startsWith('tab-run-')) {
        const k = runKey(id);
        const old = (await store.get(k))[k] || null;
        if (message.type === 'tab-run-get') return {tabId:id,run:old};
        if (message.tabId !== id) throw new Error('Run tab mismatch.');
        if (message.type === 'tab-run-arm') {
          // Each deliberate enable gets a new lease; stale checkpoints cannot revive a stop.
          const run = {armed:true,epoch:crypto.randomUUID(),checkpoint:null};
          await store.set({[k]:run}); return {tabId:id,run};
        }
        if (message.type === 'tab-run-stop') {
          const run = {armed:false,epoch:null,checkpoint:null};
          await store.set({[k]:run}); return {tabId:id,run};
        }
        if (!old?.armed || old.epoch !== message.epoch) return {tabId:id,run:old};
        const checkpoint = message.checkpoint;
        if (!checkpoint || checkpoint.tabId !== id || typeof checkpoint.path !== 'string' ||
            !Number.isFinite(checkpoint.updated)) throw new Error('Invalid run checkpoint.');
        // Keep only recovery metadata, not prompt/draft text or message bodies.
        const safe = {tabId:id,path:checkpoint.path,updated:checkpoint.updated,
          count:Number(checkpoint.count)||0,watchdogAt:checkpoint.watchdogAt,
          serviceHold:!!checkpoint.serviceHold,serviceHoldPath:checkpoint.serviceHoldPath||null};
        // v9 controller state contains only hashes, flags, route and timers.
        if (checkpoint.state) {
          const state=checkpoint.state;
          if (!['wait','prepare','verify','recover'].includes(state.stage) ||
              typeof state.path!=='string' || !Number.isFinite(state.deadline))
            throw new Error('Invalid controller state.');
          const fields=['stage','path','count','deadline','quiet','progress','busy','fullAt','nextAt',
            'serviceHold','servicePath','attempt','owned','expected','user','assistant','assistantHash',
            'seenBusy','cleared','starter','recoverPage','preparedAt','sentAt','accepted','resumeAt'];
          safe.state=Object.fromEntries(fields.filter(k=>Object.hasOwn(state,k)).map(k=>[k,state[k]]));
        }
        if (old.checkpoint && old.checkpoint.updated > safe.updated) return {tabId:id,run:old};
        const run = {...old,checkpoint:safe};
        await store.set({[k]:run}); return {tabId:id,run};
      }
      if (message.type.startsWith('tab-timing-')) {
        const k = timingKey(id);
        if (message.type === 'tab-timing-get') return {tabId:id, timings:AutoContinueTiming.load((await store.get(k))[k])};
        if (message.tabId !== id) throw new Error('Timing settings tab mismatch.');
        const timings = AutoContinueTiming.validate(message.timings);
        await store.set({[k]:timings});
        return {tabId:id,timings};
      }
      const k = key(id);
      if (message.type === 'tab-prompt-get') {
        const v = (await store.get(k))[k];
        if (!v || v.tabId !== id || typeof v.value !== 'string') return {tabId:id, value:'', preset:'custom'};
        return {...v, preset:typeof v.preset === 'string' ? v.preset : 'custom'};
      }
      if (message.tabId !== id || typeof message.value !== 'string') throw new Error('Tab mismatch or invalid prompt.');
      const preset = message.preset || 'custom';
      if (preset !== 'custom') {
        const item = (await readLibrary()).items.find(x => x.id === preset);
        if (!item || item.prompt !== message.value) throw new Error('Preset text mismatch. Select it again or save as a custom prompt.');
      }
      const v = {tabId:id, value:message.value, preset};
      await store.set({[k]:v});
      return v;
    });
    // Serialize read/modify/write operations across tabs, even after a failed request.
    queue = task.catch(() => {});
    return task;
  }
  // Callback-based response keeps messaging compatible with Chromium MV3.
  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (!types.includes(message?.type)) return;
    Promise.resolve().then(() => handleMessage(message,sender)).then(
      value => reply({ok:true,value}), error => reply({ok:false,error:String(error?.message || error)})
    );
    return true;
  });
  // Independently monitor explicitly armed tabs. Never reload a page or send a prompt here.
  const monitorName = 'auto-continue-armed-monitor';
  const repairing = new Set();
  function allowedUrl(url) {
    try { return ['https://chatgpt.com','https://chat.openai.com'].includes(new URL(url).origin); }
    catch (_) { return false; }
  }
  async function ensureTabPanel(id, epoch = null) {
    if (repairing.has(id)) return;
    repairing.add(id);
    try {
      const tab = await api.tabs.get(id);
      if (!allowedUrl(tab.url) || tab.discarded || tab.status !== 'complete') return;
      try {
        const health = await api.tabs.sendMessage(id,{type:'continue-health'},{frameId:0});
        if (health?.alive) return;
      } catch (_) {}
      if (epoch !== null) {
        const current = (await api.storage.session.get(runKey(id)))[runKey(id)];
        if (!current?.armed || current.epoch !== epoch) return;
      }
      await api.scripting.executeScript({target:{tabId:id,frameIds:[0]},files:['timings.js','engine.js','content.js']});
    } catch (_) { /* Tab unavailable or transient browser failure: next alarm retries. */ }
    finally { repairing.delete(id); }
  }
  async function monitorArmedTabs() {
    try {
      const entries = await api.storage.session.get(null);
      await Promise.allSettled(Object.entries(entries).filter(([k,v]) =>
        /^armedRun:v1:tab:\d+$/.test(k) && v?.armed && typeof v.epoch === 'string'
      ).map(([k,v])=>ensureTabPanel(Number(k.split(':').pop()),v.epoch)));
    } catch (_) {}
  }
  async function ensureMonitor() {
    try {
      if (!(await api.alarms.get(monitorName))) api.alarms.create(monitorName,{periodInMinutes:1});
    } catch (_) {}
  }
  api.alarms.onAlarm.addListener(alarm=>{if (alarm.name===monitorName) void monitorArmedTabs();});
  async function scanOpenChatTabs() {
    try {
      const tabs = await api.tabs.query({url:['https://chatgpt.com/*','https://chat.openai.com/*']});
      await Promise.allSettled(tabs.filter(t=>Number.isInteger(t.id)).map(t=>ensureTabPanel(t.id)));
    } catch (_) {}
  }
  // UI startup is independent of whether an agent is enabled. Existing open
  // tabs after install/update and normal page loads need no toolbar click.
  api.tabs.onUpdated.addListener((id,change,tab)=>{
    if (change.status === 'complete' && allowedUrl(tab.url)) void ensureTabPanel(id);
  });
  api.tabs.onActivated.addListener(({tabId})=>{void ensureTabPanel(tabId);});
  api.permissions?.onAdded?.addListener(()=>{void scanOpenChatTabs();});
  api.runtime.onStartup.addListener(()=>{void ensureMonitor();void scanOpenChatTabs();});
  api.runtime.onInstalled.addListener(()=>{void ensureMonitor();void scanOpenChatTabs();});
  void ensureMonitor();
  api.tabs.onRemoved.addListener(id => {
    queue = queue.then(() => api.storage.session?.remove([key(id),timingKey(id),runKey(id)])).catch(() => {});
  });
})();
