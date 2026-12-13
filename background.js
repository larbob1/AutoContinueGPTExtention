'use strict';
// Only handles explicit conversation-length recovery. Never authorizes ordinary sends.
const pending = new Map();
const key = id => `autocontinue:rollover:0.2.2:${id}`;
const validId = s => typeof s === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(s);
function targetFor(url) {
  if (!/^\/c\/[^/]+\/?$/.test(url.pathname)) return null;
  if (!url.search) return '/';
  return url.search === '?temporary-chat=true' ? '/?temporary-chat=true' : null;
}
function source(sender) {
  if (sender?.frameId !== 0 || !Number.isInteger(sender?.tab?.id)) return null;
  try {
    const url = new URL(sender.url);
    if (!['https://chatgpt.com','https://chat.openai.com'].includes(url.origin)) return null;
    return {id: sender.tab.id, url};
  } catch { return null; }
}
function serial(id, fn) {
  const job = (pending.get(id) || Promise.resolve()).then(fn);
  const tail = job.catch(() => {});
  pending.set(id, tail);
  tail.then(() => { if (pending.get(id) === tail) pending.delete(id); });
  return job;
}
function settings(m) {
  return typeof m?.initial === 'string' && typeof m?.repeat === 'string' && m.repeat.trim() &&
    typeof m.replaceDraft === 'boolean' && m.autoRollover === true && Number.isSafeInteger(m.count) && m.count >= 0;
}
async function handle(m, sender) {
  const s = source(sender);
  if (!s) return null;
  const {id,url} = s, k = key(id), storage = browser.storage.session;
  return serial(id, async () => {
    if (m.type === 'prepare') {
      if (!validId(m.token) || !settings(m) || m.target !== targetFor(url) || !m.target) return false;
      await storage.set({[k]: {token:m.token, origin:url.origin, target:m.target, initial:m.initial,
        repeat:m.repeat, replaceDraft:m.replaceDraft, autoRollover:true, count:m.count, at:Date.now()}});
      return true;
    }
    if (m.type === 'cancel') {
      if (!m.token || (await storage.get(k))[k]?.token === m.token) await storage.remove(k);
      return true;
    }
    if (m.type !== 'consume') return null;
    const item = (await storage.get(k))[k];
    if (!item || !validId(m.token) || item.token !== m.token) return null;
    await storage.remove(k); // One-shot, including an expired or mismatched handoff.
    const age = Date.now()-item.at;
    if (item.origin !== url.origin || item.target !== url.pathname+url.search || age < 0 || age > 60000 || !settings(item)) return null;
    return {initial:item.initial, repeat:item.repeat, replaceDraft:item.replaceDraft, autoRollover:true, count:item.count};
  });
}
browser.runtime.onMessage.addListener((m,sender) => {
  if (m?.channel !== 'autocontinue:rollover:0.2.2') return undefined;
  return handle(m,sender).catch(() => null);
});
browser.tabs.onRemoved.addListener(id => { void serial(id,()=>browser.storage.session.remove(key(id))).catch(()=>{}); });
