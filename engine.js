// Four-stage controller. Pure decisions; browser adapter performs side effects.
(() => {
  if (globalThis.AutoContinueEngine) return;
  const FOLLOWUP = 'great lets continue';
  const norm = text => String(text || '').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\u034F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
  function hash(text) {
    const value = norm(text);
    if (!value) return '';
    let h = 2166136261;
    for (const c of value) h = Math.imul(h ^ c.codePointAt(0),16777619);
    return value.length + ':' + (h >>> 0).toString(16);
  }
  const sig = turn => turn?.key || '';
  const progress = s => [sig(s.assistant),s.assistant?.hash || ''].join('|');
  const changed = (old,current) => !!current && current !== old;
  const ms = (t,k) => t[k] * 1000;
  function fresh(s,t,now,count=0) {
    return {stage:'wait',path:s.path,count,deadline:now+ms(t,'watchdog'),
      quiet:now,progress:progress(s),busy:!!s.busy,fullAt:null,nextAt:0,
      serviceHold:false,servicePath:null,attempt:0,owned:'',expected:'',
      user:'',assistant:'',seenBusy:false,cleared:false};
  }
  function restore(checkpoint,s,t,now) {
    const r = checkpoint?.state;
    if (r && ['wait','prepare','verify','recover'].includes(r.stage) &&
        Number.isFinite(r.deadline) && typeof r.path==='string') {
      return {...r,quiet:now};
    }
    const next = fresh(s,t,now,Number(checkpoint?.count)||0);
    if (checkpoint?.serviceHold) {
      next.serviceHold=true; next.servicePath=checkpoint.serviceHoldPath||checkpoint.path;
    }
    // Legacy or missing state cannot prove a previous Send was not accepted.
    // Wait for a safe new-chat recovery, not an immediate repeated submission.
    next.stage='recover';next.recoverPage=s.page;next.nextAt=now+ms(t,'recoveryRetry');
    return next;
  }
  function decide(run,s,t,now,starter) {
    let r={...run};
    const result=(status,action=null)=>({state:r,status,action});
    const expected = hash(r.starter ? starter : FOLLOWUP);
    const draft = s.draftHash || '';
    const own = !!draft && draft===r.owned && s.path===r.path;
    const blocked = s.attachment || (!!draft && !own);
    const defer=()=>{r.deadline=now+ms(t,'recoveryRetry');r.nextAt=r.deadline;};
    function recover(reason) {
      if (!norm(starter)) {defer();return result('Waiting: save a starting prompt');}
      if (blocked || s.manual) {defer();return result('Waiting: user draft or attachment preserved');}
      if (!s.supported) {defer();return result('Waiting: open ChatGPT conversation');}
      r={...fresh(s,t,now,r.count),stage:'recover',owned:own?draft:'',
        recoverPage:s.page,nextAt:now+ms(t,'recoveryRetry'),
        deadline:now+ms(t,'recoveryRetry')};
      return result(reason,{type:'new'});
    }
    // Service-level limits always win, including after page reload. No new chats
    // or repeated submits while a usage/rate limit is active.
    if (s.limit==='usage') {
      r.serviceHold=true;r.servicePath=r.servicePath||s.path;
      return result('Waiting: service usage limit');
    }
    if (r.serviceHold) {
      if (s.path!==r.servicePath || !s.editor || s.busy || s.error || s.limit)
        return result('Waiting: service availability');
      r.serviceHold=false;r.servicePath=null;
      r.deadline=now+ms(t,'watchdog');r.resumeAt=now+ms(t,'recoveryRetry');r.quiet=now;
      return result('Service available; waiting before resuming');
    }
    if (s.manual) {
      const resumeAt=r.resumeAt;
      r=fresh(s,t,now,r.count);r.resumeAt=resumeAt||0;
      return result('Manual interaction; waiting for a finished response');
    }
    if (now<(r.resumeAt||0)) return result('Waiting before resuming after service limit');
    if (r.stage==='recover') {
      if (s.home && s.page!==r.recoverPage && s.editor && !s.draftHash && !s.attachment && !s.busy && !s.user?.key && !s.assistant?.key && !s.error && !s.limit) {
        r=fresh(s,t,now,r.count);
        return result('New chat opened');
      }
      if (now<r.nextAt) return result('Waiting for new chat; retry scheduled');
      return recover('Recovery: opening a new chat');
    }
    if (r.path!==s.path) {
      // A starter submit can redirect home to its new conversation.
      if (r.stage==='verify' && r.starter && (s.home || s.chat) && (now-r.sentAt<=ms(t,'routeGrace') || r.seenBusy || changed(r.user,sig(s.user)))) {
        r.path=s.path;r.quiet=now;
      } else {
        r=fresh(s,t,now,r.count);
        return result('Conversation changed; monitoring current page');
      }
    }
    if (now<r.nextAt && r.stage==='wait') return result('Waiting before retry');
    const p=progress(s);
    if (!s.error && s.assistant?.key && p!==r.progress) {
      r.progress=p;r.quiet=now;r.deadline=now+ms(t,'watchdog');
    }
    if (r.busy!==!!s.busy) {r.busy=!!s.busy;r.quiet=now;}
    if (s.limit==='full') {
      r.fullAt=r.fullAt??now;
      if (!s.busy && now-r.fullAt>=ms(t,'fullChatSettle')) return recover('Conversation full; opening new chat');
      return result('Waiting: conversation full');
    }
    r.fullAt=null;
    if (now>=r.deadline) return recover('No progress; opening new chat');
    if (r.stage==='verify') {
      const userChanged=changed(r.user,sig(s.user));
      const assistantChanged=changed(r.assistant,sig(s.assistant)) || (!!s.assistant?.hash && s.assistant.hash!==r.assistantHash);
      const matchingUser=userChanged && s.user?.hash===r.expected;
      if (s.editor && !draft && !s.attachment) r.cleared=true;
      if (s.busy && !s.error && now-r.sentAt<=ms(t,'evidenceGrace')) r.seenBusy=true;
      if (!r.accepted && (matchingUser || (r.cleared && (r.seenBusy || (userChanged && assistantChanged && s.afterUser))))) {
        r.accepted=true;r.count++;r.deadline=now+ms(t,'watchdog');
      }
      const complete=r.accepted && !s.busy && !s.error && r.cleared &&
        s.assistant?.key && s.assistant?.hash && s.afterUser && (assistantChanged || (r.seenBusy && matchingUser)) &&
        now-r.quiet>=ms(t,'responseSettle') && (!r.starter || !s.home || s.temporary);
      if (complete) {
        r=fresh(s,t,now,r.count);
        // The response has already settled; do not wait the same interval twice.
        r.quiet=now-ms(t,'responseSettle');
        return result('Response finished');
      }
      // Retry only a clear failure with the exact original draft still intact,
      // no new turns, no busy cycle and no evidence of submission.
      const failed=s.error && s.editor && draft===r.expected && own && !s.attachment &&
        !s.busy && !userChanged && !assistantChanged && !r.accepted && !r.cleared && !r.seenBusy;
      if (failed && now-r.sentAt>=ms(t,'insertRetry')) {
        if (r.attempt>=2) return recover('Send failed twice; opening new chat');
        r.stage='prepare';r.nextAt=now+ms(t,'insertRetry');r.preparedAt=now;
        return result('Send failed; retry scheduled');
      }
      if (now-r.sentAt>=ms(t,'verify')) return result('Waiting: submission not yet verified; watchdog armed');
      return result(s.busy?'Generating response':'Verifying submitted message');
    }
    if (r.stage==='prepare') {
      if (!expected || r.expected!==expected || blocked || !s.editor || s.busy ||
          r.user!==sig(s.user) || r.assistant!==sig(s.assistant) || r.assistantHash!==(s.assistant?.hash||'')) {
        if (blocked) return result('Waiting: draft or attachment preserved');
        if (s.busy) return result('Waiting: active response');
        if (s.editor && !draft && !s.attachment && now-r.preparedAt>=ms(t,'insertRetry')) {
          r=fresh(s,t,now,r.count);r.nextAt=now+ms(t,'insertRetry');
          return result('Composer changed; retrying');
        }
        return result('Waiting: composer verification');
      }
      if (!draft) {
        if (now-r.preparedAt>=ms(t,'insertRetry')) {
          r.preparedAt=now;return result('Retrying prompt insertion',{type:'insert',starter:r.starter});
        }
        return result('Waiting for prompt insertion');
      }
      if (draft!==expected) return result('Waiting: unverified draft');
      if (now-r.preparedAt>=ms(t,'sendReady') && !s.sendReady)
        return recover('Send unavailable; opening new chat');
      if (now<r.nextAt || now-r.preparedAt<ms(t,'beforeSend') || !s.sendReady)
        return result('Prompt ready; waiting for Send');
      r.stage='verify';r.sentAt=now;r.attempt++;r.accepted=false;r.cleared=false;r.seenBusy=false;
      r.quiet=now;r.deadline=now+ms(t,'watchdog');
      return result('Submitting prompt',{type:'send',expected});
    }
    if (!s.supported || !s.editor || s.busy || blocked || s.error)
      return result(s.busy?'Generating response':blocked?'Waiting: existing draft preserved':'Waiting for composer / response');
    const start=s.home && !s.user?.key && !s.assistant?.key;
    if (!start && (!s.assistant?.key || !s.assistant?.hash || !s.afterUser)) return result('Waiting for assistant response');
    if (start && !norm(starter)) return result('Waiting: save a starting prompt');
    if (now-r.quiet<ms(t,start?'newChatSettle':'responseSettle')) return result('Response / new chat settling');
    const h=hash(start?starter:FOLLOWUP);
    r={...r,stage:'prepare',starter:start,expected:h,owned:h,user:sig(s.user),assistant:sig(s.assistant),
      assistantHash:s.assistant?.hash||'',preparedAt:now,nextAt:now,attempt:0};
    return result('Preparing prompt',{type:'insert',starter:start});
  }
  globalThis.AutoContinueEngine=Object.freeze({FOLLOWUP,hash,norm,fresh,restore,decide});
})();
