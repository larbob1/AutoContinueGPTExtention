const api = globalThis.browser || globalThis.chrome;
const $ = id => document.getElementById(id);
let tabId, checking = false, command = false;
// Bind this popup to the tab it was opened for, even if focus changes later.
const target = api.tabs.query({active:true,currentWindow:true}).then(([tab]) => {
  if (!Number.isInteger(tab?.id)) throw new Error('No active tab');
  return tabId = tab.id;
});
async function ask(type) {
  const isStatus = type === 'continue-status';
  if (isStatus ? checking || command : command) return;
  if (isStatus) checking = true; else { command = true; $('start').disabled = $('stop').disabled = true; }
  try {
    const id = await target;
    const result = await api.tabs.sendMessage(id,{type});
    if (isStatus && command) return;
    $('status').textContent = result.status + (result.enabled || result.count ? ` · ${result.count} sent` : '');
    $('start').disabled = result.enabled || !result.ready;
    $('stop').disabled = !result.enabled;
  } catch (_) {
    $('status').textContent = 'Cannot connect. Refresh the ChatGPT tab, then reopen this popup.';
    $('start').disabled = $('stop').disabled = true;
  } finally { if (isStatus) checking = false; else command = false; }
}
$('start').addEventListener('click',()=>ask('continue-start'));
$('stop').addEventListener('click',()=>ask('continue-stop'));
ask('continue-status');
setInterval(()=>ask('continue-status'),2000);
