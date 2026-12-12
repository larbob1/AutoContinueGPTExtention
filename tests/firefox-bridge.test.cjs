"use strict";
const {createFirefoxBridge}=require("../firefox-bridge.js");
async function tests(createFirefoxBridge){
 const checks=[],assert=(n,v)=>{if(!v)throw Error(n);checks.push(n)};
 async function rejects(n,f){let ok=false;try{await f()}catch{ok=true}assert(n,ok)}
 const vals={},sessions={},records={};let seq=0,failLive=false,failStop=false;
 const makeId=()=>"id-"+(++seq),copy=x=>JSON.parse(JSON.stringify(x));
 const api={sessions:{async getTabValue(i,k){return vals[i]},async setTabValue(i,k,v){vals[i]=v}},storage:{session:{async get(k){return {[k]:sessions[k]}},async set(v){if(failLive){failLive=false;throw Error("session failure")}Object.assign(sessions,v)}}}};
 const store={async read(id){return copy(records[id]||{enabled:false,epoch:null,revision:0,settings:{startingPrompt:"s",repeatingPrompt:"r",replaceDraft:false}})},async arm(id,rev){const old=await this.read(id);if(old.enabled||rev!==old.revision)throw Error("stale");return records[id]={...old,enabled:true,epoch:makeId(),revision:rev+1}},async stop(id){if(failStop){failStop=false;throw Error("disk")}const old=await this.read(id);return records[id]={...old,enabled:false,epoch:null,revision:old.revision+1}},async authorize(id,e,v){const x=await this.read(id);return x.enabled&&x.epoch===e&&x.revision===v},async checkpoint(id,e,v,value){if(!await this.authorize(id,e,v))throw Error("stale");return records[id]={...records[id],revision:v+1,checkpoint:{state:value}}},async saveSettings(id,rev,value){const old=await this.read(id);if(old.enabled||old.revision!==rev)throw Error("stale");return records[id]={...old,settings:value,revision:rev+1}},async listPresets(){return {revision:0,items:[]}}};
 const create=()=>createFirefoxBridge({api,store,makeId});
 const sender=(i=1)=>({frameId:0,url:"https://chatgpt.com/c/a",tab:{id:i,url:"https://chatgpt.com/c/a"}});
 let b=create();const call=(type,extra={},i=1)=>b.handle({type,...extra},sender(i));
 const fresh=await call("read");assert("fresh tab starts off",!fresh.enabled);
 const id=vals[1];const armed=await call("arm",{revision:fresh.revision});assert("enable requires live lease",armed.enabled&&sessions["autocontinue-live-lease-v1:"+id].epoch===armed.epoch);
 assert("authorized active run",await call("authorize",{epoch:armed.epoch,revision:armed.revision}));
 b=create();assert("background restart restores active run",(await call("read")).enabled);
 const c=await call("checkpoint",{epoch:armed.epoch,revision:armed.revision,value:{phase:"verify"}});assert("checkpoint forwarded",c.checkpoint.state.phase==="verify");
 vals[2]=id;const dup=await call("read",{},2);assert("duplicated live tab gets distinct identity",vals[2]!==id&&!dup.enabled);
 assert("original remains active",(await call("read")).enabled);
 b=create();vals[4]=id;await call("read",{},4);assert("duplicate arriving before owner cannot steal active lease",vals[4]!==id&&(await call("read")).enabled);
 await rejects("foreign origin rejected",()=>b.handle({type:"read"},{...sender(),url:"https://example.org"}));
 await rejects("lookalike hostname rejected",()=>b.handle({type:"read"},{...sender(),url:"https://chatgpt.com.example.org/"}));
 await rejects("subframe rejected",()=>b.handle({type:"read"},{...sender(),frameId:2}));
 assert("unknown message ignored",await call("not-a-command")===undefined);
 failStop=true;await rejects("failed stop reported",()=>call("stop"));
 assert("failed stop revoked live lease",sessions["autocontinue-live-lease-v1:"+id]===null);
 b=create();assert("revoked lease cannot revive after background restart",!(await call("read")).enabled);
 const off=await call("read");const next=await call("arm",{revision:off.revision});assert("explicit rearm works",next.enabled&&next.epoch!==armed.epoch);
 for(const k of Object.keys(sessions))delete sessions[k];
 b=create();assert("full browser restart requires rearm",!(await call("read")).enabled);
 const saved=await call("read");assert("settings retained on restart",saved.settings.startingPrompt==="s");
 failLive=true;await rejects("failed live lease cannot confirm enable",()=>call("arm",{revision:saved.revision}));
 assert("failed enable leaves off",!(await call("read")).enabled);
 const latest=await call("read");await call("arm",{revision:latest.revision});await b.removed(1);assert("closed tab revoked",!records[id].enabled);
 vals[3]=id;assert("restored closed tab does not silently run",!(await call("read",{},3)).enabled);
 return checks;
}
tests(createFirefoxBridge).then(r=>console.log(`${r.length} Firefox bridge checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
