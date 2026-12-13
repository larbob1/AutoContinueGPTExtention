"use strict";
// Load store.js, firefox-bridge.js and state-transport.js before this script.
(()=>{
 const api=browser,makeId=()=>crypto.randomUUID();
 const readDeadline=task=>withDeadline(task,2500);
 const store=createStore({storage:api.storage.local,makeId,readDeadline});
 const scheduler=createActionScheduler({storage:api.storage.session,readDeadline,report:message=>console.warn("AutoContinue:",message)});
 const bridge=createFirefoxBridge({api,store,makeId,scheduler,readDeadline});
 installToolbarStop({api,bridge,deadline:readDeadline,report:(message,tabId)=>console.warn("AutoContinue:",message,tabId)});
 const supervisor=createProgressSupervisor({api,bridge,watch:progressWatch,report:(message,tabId)=>console.warn("AutoContinue:",message,tabId)});
 installBackgroundTransport({api,bridge,onActivity:supervisor.retryAlarm,report:message=>console.warn("AutoContinue:",message)});
})();
