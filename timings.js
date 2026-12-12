// Shared timing schema. Values are whole seconds; conversion to milliseconds happens at runtime.
(() => {
  const fields = Object.freeze([
    ['watchdog','Inactivity before new chat',1200,60,86400],
    ['recoveryRetry','Failed recovery retry',1200,60,86400],
    ['responseSettle','Response settling',20,1,3600],
    ['newChatSettle','New chat settling',15,1,3600],
    ['beforeSend','Before clicking Send',10,1,3600],
    ['fullChatSettle','Chat-full notice settling',15,1,3600],
    ['sendReady','Send button timeout',90,5,86400],
    ['verify','Submission / navigation verification timeout',180,5,86400],
    ['insertRetry','Composer insertion retry',15,1,3600],
    ['routeGrace','New chat route grace',60,5,3600],
    ['evidenceGrace','Submission evidence window',60,5,3600],
    ['poll','Page check interval',1,1,60]
  ].map(Object.freeze));
  const defaults = () => Object.fromEntries(fields.map(([key,,value]) => [key,value]));
  function validate(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid timing settings');
    const result = {};
    for (const [key,label,,min,max] of fields) {
      const n = value[key];
      if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(label+' must be '+min+'–'+max+' seconds.');
      result[key] = n;
    }
    if (result.sendReady <= result.beforeSend) throw new Error('Send button timeout must exceed the before-Send delay.');
    if (result.watchdog <= Math.max(result.responseSettle,result.newChatSettle,result.beforeSend,result.fullChatSettle)) throw new Error('Inactivity timeout must exceed each settling delay.');
    if (result.recoveryRetry <= result.newChatSettle + result.beforeSend) throw new Error('Recovery retry must exceed the combined new-chat and before-Send delays.');
    if (result.poll > Math.min(result.responseSettle,result.newChatSettle,result.beforeSend,result.fullChatSettle,result.insertRetry)) throw new Error('Page check interval must not exceed the shortest settling or retry delay.');
    return result;
  }
  function load(value) { try { return validate({...defaults(),...value}); } catch (_) { return defaults(); } }
  globalThis.AutoContinueTiming = Object.freeze({fields, defaults, validate, load});
})();
