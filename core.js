"use strict";
function decide(state, obs, now) {
  const MIN20=1200000;
  const wait=(reason, stateOut=state)=>({action:"wait",reason,state:stateOut});
  const act=(action,reason,patch={})=>({action,reason,state:{...state,...patch}});
  if (!state.enabled) return wait("disabled");
  if (obs.usageLimited) return wait("usage limit",{...state,serviceHold:true});
  if (state.serviceHold) {
    if (obs.serviceAvailable!==true) return wait("waiting for confirmed service availability");
    return wait("service available; cooldown",{...state,serviceHold:false,retryAt:now+60000});
  }
  if (now<(state.retryAt||0)) return wait("cooldown");
  if (!obs.online || !obs.supported || !obs.authenticated) return wait("browser or service unavailable");
  if (obs.manualInteraction || obs.attachment || (obs.draft && !obs.ownedDraft && !state.replaceDraft)) return wait("user activity or draft protected");
  if (state.phase==="recover") {
    if (obs.blank && obs.ready && obs.pageId && obs.pageId!==state.recoveryPage && !obs.busy && !obs.draft) {
      return wait("new chat confirmed",{...state,phase:"idle",attempts:0,deadline:0,retryAt:0});
    }
    return act("new-chat","recovery retry",{retryAt:now+MIN20,recoveryPage:obs.pageId});
  }
  if (obs.contextFull && !obs.busy) return act("new-chat","conversation full",{phase:"recover",recoveryPage:obs.pageId,retryAt:now+MIN20});
  if (state.phase==="verify") {
    if (obs.accepted===true) return wait("submission confirmed",{...state,phase:"response",deadline:now+MIN20});
    if (obs.definiteSendFailure && obs.sameUnsentDraft && !obs.busy && !obs.newTurn) {
      if ((state.attempts||0)<2) return act("retry-send","definite failure",{attempts:(state.attempts||0)+1,deadline:now+MIN20,retryAt:0});
      return act("new-chat","repeated definite failure",{phase:"recover",recoveryPage:obs.pageId,retryAt:now+MIN20});
    }
    if (now>=state.deadline && !obs.busy) return act("new-chat","submission uncertain; do not duplicate",{phase:"recover",recoveryPage:obs.pageId,retryAt:now+MIN20});
    return wait("submission verification");
  }
  if (state.phase==="response") {
    if (obs.responseComplete && !obs.busy) return wait("response completed",{...state,phase:"idle",attempts:0,deadline:0});
    if (now>=state.deadline) return act("new-chat","response deadline exceeded",{phase:"recover",recoveryPage:obs.pageId,retryAt:now+MIN20});
    return wait("response pending");
  }
  if (obs.busy || !obs.ready || !(obs.blank || obs.responseComplete)) return wait("chat not ready");
  if (!state.startingPrompt?.trim() || !state.repeatingPrompt?.trim()) return wait("configure both prompts");
  return act(obs.blank?"send-start":"send-repeat","chat ready",{phase:"verify",attempts:1,deadline:now+MIN20,retryAt:0});
}
if (typeof module !== "undefined") module.exports={decide};
