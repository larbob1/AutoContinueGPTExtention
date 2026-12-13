"use strict";
const {createContentController}=require("../content-controller.js");
async function tests(createContentController){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let rec={enabled:true,epoch:"e",revision:0,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},progress:{epoch:"e",sequence:0,lastProgressAt:1000}},ui,reads=0,ticks=0,libs=0,stops=0,fail=true;
 const store={read:async()=>{reads++;return rec},listPresets:async()=>{libs++;if(fail)throw Error("library unavailable");return {revision:0,items:[]}}};
 const c=createContentController({store,makeRuntime:o=>({tick:async()=>{ticks++;await o.store.read();return true},stop:async()=>{stops++;rec={...rec,enabled:false,epoch:null,progress:null};return true}}),makeAdapter:()=>({observe:()=>({online:true,authenticated:true,supported:true,ready:true,attachment:false})}),publish:s=>ui=s,clock:()=>1000});
 await c.tick();check("active startup bypasses optional library",ticks===1&&libs===0&&ui.enabled);
 check("active startup exposes stop and correct settings",ui.enabled&&ui.settings.startingPrompt==="start"&&!ui.ready);
 await c.tick();check("active tick continues without library",ticks===2&&libs===0);
 check("health remains available",c.health("e")?.epoch==="e");
 check("active edit denied without library access",!(await c.action("save-settings",{})).ok&&libs===0);
 check("stop independent of library",(await c.action("stop")).ok&&stops===1&&!ui.enabled&&libs===0);
 await c.tick();check("disabled library error leaves automation off",!ui.enabled&&libs===1);
 fail=false;await c.tick();check("disabled library recovery restores editing",ui.ready&&!ui.enabled&&libs===2);
 return R;
}
tests(createContentController).then(r=>console.log(`${r.length} active library isolation checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
