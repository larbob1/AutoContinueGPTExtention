// One loop per tab. No background worker or submission verification.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const find = selectors => [...document.querySelectorAll(selectors)]
  .find(element => element.getClientRects().length);
const composer = () => find('#prompt-textarea[contenteditable="true"], textarea#prompt-textarea, form[data-chatgpt-composer] [contenteditable="true"]');
const sendButton = () => {
  const selectors = ['button[data-testid="send-button"]', 'button[data-testid="composer-send-button"]', 'button[aria-label="Send prompt"]', 'button[aria-label="Send message"]', 'button#composer-submit-button'];
  for (const selector of selectors) {
    const button = find(selector);
    if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && !/stop|voice|dictat/i.test((button.getAttribute('aria-label') || '') + ' ' + (button.getAttribute('data-testid') || ''))) return button;
  }
  return null;
};
const generating = () => !!find('button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop streaming"], button[aria-label="Stop response"], form[data-chatgpt-composer] button[aria-label="Stop"]');
const latestReply = () => [...document.querySelectorAll('[data-message-author-role="assistant"]')].at(-1);
let active = null;
let status = 'Stopped';
let count = 0;
let log = [];
function report(text) { if (status !== text) { status = text; log.push(new Date().toISOString()+' '+text); if(log.length>100)log.shift(); } }
const visible = e => e.getClientRects().length && !e.closest('[hidden],[aria-hidden=true],[inert]');
const attachments = () => [...document.querySelectorAll('[data-testid*=file-preview],[data-testid*=upload-progress],[data-attachment-id],[aria-label*="remove attachment" i],[aria-label*="remove file" i]')].some(e=>visible(e)&&!e.closest('[data-message-author-role],nav,aside'));
function serviceBlock(){
 const alerts=[...document.querySelectorAll('[role=alert],[data-testid=error-message]')].filter(e=>visible(e)&&!e.closest('[data-message-author-role]')).map(e=>(e.innerText||e.textContent||'').trim());
 if(alerts.some(t=>/^(?:too many requests|(?:usage|rate|message) limit (?:reached|exceeded)|you(?:'|’)ve (?:reached|hit) (?:your |the )?(?:usage|message|rate|(?:free|plus|pro|go) plan) limit)/i.test(t)))return 'Usage limit reached. Stop until service is available.';
 if(alerts.some(t=>/^(?:this conversation (?:has reached|is at) (?:its |the )?(?:maximum|limit)|you(?:'|’)ve reached the maximum length for this conversation)/i.test(t)))return 'Conversation full. Open a new chat and Enable.';
 return null;
}
function canRun(run){if(active!==run)return false;const reason=serviceBlock();if(reason){active=null;report(reason);return false;}return true;}


async function wait(run, condition) {
  while (canRun(run)) {
    const result = condition();
    if (result) return result;
    await sleep(500);
  }
  return null;
}

const draft = () => {
  const box = composer();
  return box ? (box instanceof HTMLTextAreaElement ? box.value : box.innerText || box.textContent || '').trim() : '';
};

async function send(run, prompt) {
  const deadline = Date.now() + 2500;
  while (canRun(run) && Date.now() < deadline) {
    if (!generating() && !attachments() && draft() === prompt.trim()) {
      const button = sendButton();
      if (button) {
        button.click();
        await sleep(800);
        if (!canRun(run) || generating() || !draft() || attachments()) return;
        return;
      }
    }
    await sleep(100);
  }
  if (!canRun(run) || generating() || !draft() || attachments()) return;
  const box = composer();
  if (!box || draft() !== prompt.trim()) return;
  const blocked = [...document.querySelectorAll('button[data-testid="send-button"],button[data-testid="composer-send-button"],button[aria-label="Send prompt"],button[aria-label="Send message"]')].some(e=>visible(e)&&(e.disabled||e.getAttribute('aria-disabled')==='true'));
  if(blocked)return;
  box.focus();
  const options = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
  box.dispatchEvent(new KeyboardEvent('keydown', options));
  box.dispatchEvent(new KeyboardEvent('keyup', options));
}

function write(box, text) {
  box.focus();
  if (box instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    const range = document.createRange();
    range.selectNodeContents(box);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    // Firefox's native editing command also updates the page's editor state.
    if (!document.execCommand('insertText', false, text)) {
      throw new Error('Could not enter prompt. Press Start to retry.');
    }
  }
  box.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
}

async function loop(run, initial, repeat) {
  let prompt = initial.trim() ? initial : repeat;
  while (canRun(run)) {
    report('Waiting for chat to be ready');
    const box = await wait(run, () => {
      if(generating()||!composer())return null;
      if(attachments()){report('Attachment protected');return null;}
      if(draft()&&!run.replaceDraft){report('Unsent draft protected');return null;}
      return composer();
    });
    if (!canRun(run) || !box) return;
    write(box, prompt);
    report('Sending prompt');
    const previousReply = latestReply();
    const previousText = previousReply?.textContent;
    await send(run, prompt);
    if (active !== run) return;
    report(draft() && !generating() ? 'Prompt not sent; click Send manually or Stop' : 'Waiting for reply');
    // A fast reply may finish before the first poll, so also look for a new reply.
    await wait(run, () => {
      const reply = latestReply();
      return generating() || (reply && (reply !== previousReply || reply.textContent !== previousText));
    });
    if (active !== run) return;
    report('Waiting for reply to finish');
    // Require two seconds without a Stop control before continuing.
    let idleSince = null;
    await wait(run, () => {
      if (generating()) { idleSince = null; return false; }
      idleSince ??= Date.now();
      return Date.now() - idleSince >= 2000;
    });
    if (active !== run) return;
    count++;
    prompt = repeat;
  }
}

browser.runtime.onMessage.addListener(message => {
  if (message.type === 'start' && !active && typeof message.repeat === 'string' && message.repeat.trim()) {
    const run = {replaceDraft: message.replaceDraft===true};
    count=0;log=[];active = run;
    loop(run, message.initial || '', message.repeat).catch(error => {
      if (active === run) { active = null; report('Error: ' + error.message); }
    });
  }
  if (message.type === 'stop') { active = null; report('Stopped'); }
  return Promise.resolve({ running: !!active, status, count, log: [...log] });
});
