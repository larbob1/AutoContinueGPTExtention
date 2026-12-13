"use strict";
// Load store.js, firefox-bridge.js and state-transport.js before this script.
(()=>{
 const api=browser,makeId=()=>crypto.randomUUID();
 const store=createStore({storage:api.storage.local,makeId,readDeadline:task=>withDeadline(task,2500)});
 const scheduler=createActionScheduler({storage:api.storage.session});
 const bridge=createFirefoxBridge({api,store,makeId,scheduler});
 installBackgroundTransport({api,bridge,report:message=>console.warn("AutoContinue:",message)});
 createProgressSupervisor({api,bridge,watch:progressWatch,report:(message,tabId)=>console.warn("AutoContinue:",message,tabId)});
})();
