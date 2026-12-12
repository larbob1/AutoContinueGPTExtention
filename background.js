"use strict";
// Load store.js, firefox-bridge.js and state-transport.js before this script.
(()=>{
 const api=browser,makeId=()=>crypto.randomUUID();
 const store=createStore({storage:api.storage.local,makeId});
 const bridge=createFirefoxBridge({api,store,makeId});
 installBackgroundTransport({api,bridge,report:message=>console.warn("AutoContinue:",message)});
})();
