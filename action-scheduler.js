"use strict";
function createActionScheduler({storage,clock=Date.now,windowMs=5000}){
 const key="autocontinue:action-window:v1";
 let tail=Promise.resolve();
 function acquire(owner){
  const job=tail.then(async()=>{
   if(typeof owner!=="string"||!owner)throw Error("Missing scheduler owner");
   const now=clock(),old=(await storage.get(key))[key];
   if(!Number.isFinite(now)||now<0)throw Error("Invalid clock");
   if(old!==undefined&&(!old||!Number.isFinite(old.issuedAt)||!Number.isFinite(old.expiresAt)||old.expiresAt<old.issuedAt))throw Error("Invalid scheduler state");
   if(old&&(now<old.issuedAt||now<old.expiresAt))return null;
   const grant={owner,issuedAt:now,expiresAt:now+windowMs};
   await storage.set({[key]:grant});
   if(clock()>=grant.expiresAt)return null;
   return {issuedAt:grant.issuedAt,expiresAt:grant.expiresAt};
  });
  tail=job.catch(()=>{});return job;
 }
 return {acquire};
}
if(typeof module!=="undefined")module.exports={createActionScheduler};
