"use strict";
const {createContentController}=require("../content-controller.js");
async function tests(createContentController){
 const R=[],check=(n,v)=>{if(!v)throw Error(n);R.push(n)};
 let now=1000,ui;const base={enabled:true,epoch:"e",revision:0,settings:{startingPrompt:"start",repeatingPrompt:"next",replaceDraft:false},progress:{epoch:"e",sequence:0,lastProgressAt:1000},checkpoint:null};
 let rec=base;const c=createContentController({store:{read:async()=>rec,listPresets:async()=>({items:[],revision:0})},makeRuntime:o=>({tick:async()=>{await o.store.read();return true},stop:async()=>{rec={...rec,enabled:false,progress:null};return true}}),makeAdapter:()=>({}),publish:s=>ui=s,clock:()=>now});
 await c.tick();check("new run reports zero verified responses",ui.count===0&&!ui.progressOverdue);
 now=1800999;await c.tick();check("before threshold not overdue",!ui.progressOverdue);
 now=1801000;await c.tick();check("exact 30-minute overdue indication",ui.progressOverdue&&ui.progressMinutes===30);
 rec={...rec,checkpoint:{state:{phase:"verify"}},revision:1};await c.tick();check("send intent does not clear incident",ui.count===0&&ui.progressOverdue);
 rec={...rec,checkpoint:{state:{phase:"response"}},revision:2};await c.tick();check("partial response does not clear incident",ui.count===0&&ui.progressOverdue);
 rec={...rec,progress:{epoch:"e",sequence:1,lastProgressAt:now},revision:3};await c.tick();check("verified response clears incident and increments count",ui.count===1&&!ui.progressOverdue&&ui.progressMinutes===0);
 rec={...rec,progress:{epoch:"other",sequence:9,lastProgressAt:now}};await c.tick();check("unrelated epoch not displayed",ui.count===null);
 rec={...rec,progress:{epoch:"e",sequence:1,lastProgressAt:now+1}};await c.tick();check("invalid future timestamp not displayed",ui.count===null);
 await c.action("stop");check("stop clears active-run indicator",ui.count===null&&!ui.progressOverdue);
 return R;
}
tests(createContentController).then(r=>console.log(`${r.length} progress display checks passed`)).catch(e=>{console.error(e);process.exitCode=1});
