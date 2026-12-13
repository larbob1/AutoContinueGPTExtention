"use strict";
const {installBackgroundTransport,createStateTransport}=require("../state-transport.js");
const {createFirefoxBridge}=require("../firefox-bridge.js");
const {createContentController}=require("../content-controller.js");
async function tests(installBackgroundTransport,createStateTransport,createFirefoxBridge,createContentController){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let listener,events={addListener:f=>{listener=f},removeListener(){}},logs=[];
 let fail="read",savedIdentity;const api={sessions:{async getTabValue(){if(fail==="read")throw Error("private detail");return savedIdentity},async setTabValue(_tab,_key,value){if(fail==="write")throw Error("private detail");savedIdentity=value}},storage:{session:{get:async()=>({}),set:async()=>{}}},runtime:{onMessage:events},tabs:{onRemoved:{addListener(){},removeListener(){}}}};
 const record={enabled:false,revision:0,settings:{startingPrompt:"",repeatingPrompt:"next",replaceDraft:false}};
 const store={read:async()=>record,listPresets:async()=>({items:[],revision:0})};
 const bridge=createFirefoxBridge({api,store,makeId:()=>"tab-one"});
 installBackgroundTransport({api,bridge,report:s=>logs.push(s)});
 const sender={frameId:0,url:"https://chatgpt.com/",tab:{id:1,url:"https://chatgpt.com/"}};
 const timers={set:()=>1,clear:()=>{}};
 const client=createStateTransport({send:m=>listener(m,sender),timers});
 async function code(fn){try{await fn();return null}catch(e){return e.diagnosticCode}}
 check("tab read stage identified",await code(()=>client.read("id"))==="TAB_ID_READ");
 fail="write";check("tab write stage identified",await code(()=>client.read("id"))==="TAB_ID_WRITE");
 fail=null;check("recovered initialization",!(await client.read("id")).enabled);
 const wrong=createStateTransport({send:m=>listener(m,{...sender,frameId:1}),timers});
 check("frame validation retained",await code(()=>wrong.read("id"))==="SENDER_FRAME");
 check("no private error detail in logs",!logs.join().includes("private detail"));
 let ui;fail="read";
 const c=createContentController({store:client,makeRuntime:()=>({tick:async()=>true}),makeAdapter:()=>({}),publish:s=>ui=s});
 await c.tick();check("startup UI reports diagnostic",ui.status.includes("TAB_ID_READ")&&!ui.ready);
 fail=null;await c.tick();check("startup retries and enables controls",ui.ready);
 return R;
}
tests(installBackgroundTransport,createStateTransport,createFirefoxBridge,createContentController).then(r=>console.log(`${r.length} startup diagnostic checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
