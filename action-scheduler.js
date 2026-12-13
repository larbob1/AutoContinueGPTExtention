"use strict";
function createActionScheduler({storage,clock=Date.now,windowMs=5000,waiterTtlMs=15000,readDeadline=task=>task(),report=()=>{}}){
 const key="autocontinue:action-window:v1";
 let tail=Promise.resolve(),pendingWrite=null;
 function serial(fn){const job=tail.then(fn);tail=job.catch(()=>{});return job}
 function validOwner(owner){return typeof owner==="string"&&owner.length>0&&owner.length<=256}
 async function load(){
  const old=(await readDeadline(()=>storage.get(key)))[key],now=clock();
  if(!Number.isFinite(now)||now<0)throw Error("Invalid clock");
  if(old===undefined)return {now,state:{version:2,lastClock:now,grant:null,waiters:[]}};
  // Migrate a previously persisted exclusive window without releasing it early.
  const state=old?.version===2?old:{version:2,lastClock:old?.issuedAt,grant:old,waiters:[]};
  const g=state.grant;
  if(!Number.isFinite(state.lastClock)||!Array.isArray(state.waiters)||
     (g!==null&&(!validOwner(g?.owner)||!Number.isFinite(g.issuedAt)||!Number.isFinite(g.expiresAt)||g.expiresAt<=g.issuedAt))||
     state.waiters.some(w=>!validOwner(w?.owner)||!Number.isFinite(w.seenAt)||w.seenAt>state.lastClock)||
     new Set(state.waiters.map(w=>w.owner)).size!==state.waiters.length)throw Error("Invalid scheduler state");
  if(now<state.lastClock)return {now,state:null};
  return {now,state:{...state,lastClock:now,grant:g&&now<g.expiresAt?g:null,waiters:state.waiters.filter(w=>now-w.seenAt<waiterTtlMs)}};
 }
 async function save(state){
  const marker={startedAt:clock(),reported:false};
  pendingWrite=marker;
  try{await storage.set({[key]:state})}
  finally{if(pendingWrite===marker)pendingWrite=null}
 }
 function stalled(){
  if(!pendingWrite)return false;
  const age=clock()-pendingWrite.startedAt;
  if(!Number.isFinite(age)||age<0||age<8000)return false;
  if(!pendingWrite.reported){
   pendingWrite.reported=true;
   try{report("Scheduler write pending; no competing reservation issued")}catch{}
  }
  return true;
 }
 function acquire(owner,eligible=()=>true){
  // Once a write is known stalled, decline additional reservations without
  // accumulating more queued promises. The original write retains ownership.
  if(!validOwner(owner)||typeof eligible!=="function")return Promise.reject(Error("Invalid scheduler request"));
  if(stalled())return Promise.resolve(null);
  return serial(async()=>{
   if(!validOwner(owner)||typeof eligible!=="function")throw Error("Invalid scheduler request");
   // Eligibility is synchronous and side-effect free. Check both before
   // the read and after it: a queued request may expire or be revoked.
   if(eligible()!==true)return null;
   const {now,state}=await load();if(!state||eligible()!==true)return null;
   const waiting=state.waiters.find(w=>w.owner===owner);
   if(waiting)waiting.seenAt=now;else state.waiters.push({owner,seenAt:now});
   if(state.grant||state.waiters[0].owner!==owner){await save(state);return null}
   state.waiters.shift();
   const grant={owner,issuedAt:now,expiresAt:now+windowMs};state.grant=grant;
   await save(state);
   const after=clock();
   if(after<grant.issuedAt||after>=grant.expiresAt||eligible()!==true)return null;
   return {issuedAt:grant.issuedAt,expiresAt:grant.expiresAt};
  });
 }
 function cancel(owner){
  return serial(async()=>{
   if(!validOwner(owner))throw Error("Invalid scheduler owner");
   const {state}=await load();if(!state)return false;
   // An absent or expired waiter needs no mutation. Expired entries are
   // filtered again on every future load, and never grant an action.
   if(!state.waiters.some(w=>w.owner===owner))return true;
   state.waiters=state.waiters.filter(w=>w.owner!==owner);
   // Do not revoke an active reservation early: its original effect may
   // still be in flight. Cancel only future queue membership.
   await save(state);return true;
  });
 }
 return {acquire,cancel};
}
if(typeof module!=="undefined")module.exports={createActionScheduler};
