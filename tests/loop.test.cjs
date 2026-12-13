"use strict";
const {createLoop,createChatPage}=require("../loop.js");
async function runLoopTests(createLoop,createChatPage){
 const results=[];
 const assert=(v,n)=>{if(!v)throw Error(n);results.push(n)};
 function fixture(options={}){
  let now=0,value=options.draft||"",busyUntil=options.busyUntil||0,reply=options.existing?{node:{},text:"old"}:null,limit=options.limit||null,box={id:"editor"},sent=[],status=[],version=0,clicks=0,enters=0,loop,completed=0,lastSend=null;
  const submit=()=>{sent.push(value);lastSend=now;value="";busyUntil=now+700};
  const page={editor:()=>options.missing&&now<1500?null:box,draft:()=>value.trim(),generating:()=>now<busyUntil,latestReply:()=>reply,attachment:()=>!!options.attachment&&now<4000,block:()=>limit,blank:()=>!options.existing,editingPanel:()=>false,userVersion:()=>version,
   write:(_,p)=>{value=p},sendControl:()=>({button:options.noButton||options.disabled?null:{},blocked:!!options.disabled}),
   click:()=>{clicks++;if(!options.fail)submit()},enter:()=>{enters++;if(!options.fail)submit()}};
  const sleep=async ms=>{now+=ms;
   if(lastSend!==null&&now>=busyUntil){reply={node:{},text:"reply "+sent.length};lastSend=null}
   if(options.clearDraftAt&&now>=options.clearDraftAt&&!sent.length&&value===options.draft)value="";
   if(options.stopAt&&now>=options.stopAt)loop.stop();
   if(now>30000)throw Error("test clock exhausted");
  };
  let rollover=0;
  loop=createLoop({page,sleep,clock:()=>now,notify:s=>{status.push(s.status);completed=s.count;if(options.finish&&s.count>=options.finish&&s.enabled)loop.stop()},rollover:async()=>{rollover++;return true}});
  return {loop,page,sent,status,metrics:()=>({now,clicks,enters,completed,rollover,value}),setLimit:v=>limit=v};
 }
 async function run(o,settings={startingPrompt:"first",repeatingPrompt:"next",replaceDraft:false}){const f=fixture(o);if(!f.loop.start(settings))throw Error("start failed");await f.loop.settled();return f}
 let f=await run({finish:3});assert(f.sent.join(",")==="first,next,next"&&f.metrics().completed===3,"starter then two repeats, completed replies");
 f=await run({finish:2,existing:true});assert(f.sent.join(",")==="next,next","existing chat continues without starter");
 f=await run({finish:1},{startingPrompt:"",repeatingPrompt:"next"});assert(f.sent[0]==="next","optional starting prompt");
 f=await run({finish:1,missing:true});assert(f.sent[0]==="first","missing editor recovers");
 f=await run({finish:1,attachment:true});assert(f.sent.length===1&&f.status.some(s=>s.includes("Attachment protected")),"attachment waits without preventing recovery");
 f=await run({finish:1,draft:"manual",clearDraftAt:4000});assert(f.sent.length===1&&f.status.some(s=>s.includes("Unsent draft")),"manual draft protected then resumes");
 f=await run({finish:1,draft:"manual"},{startingPrompt:"first",repeatingPrompt:"next",replaceDraft:true});assert(f.sent[0]==="first","explicit draft replacement");
 f=await run({stopAt:1000});assert(f.sent.length===0,"Stop during readiness prevents send");
 f=await run({stopAt:2300});assert(f.sent.length===1&&!f.loop.state().enabled,"Stop during reply prevents further send");
 f=await run({limit:"usage"});assert(f.sent.length===0&&!f.loop.state().enabled&&f.metrics().rollover===0,"usage limit stops without navigation");
 f=await run({limit:"context"});assert(f.sent.length===0&&f.metrics().rollover===1,"explicit context rollover once");
 f=await run({limit:"context",draft:"manual"});assert(f.metrics().rollover===0&&f.metrics().value==="manual","context rollover preserves manual draft");
 f=await run({finish:1,noButton:true});assert(f.metrics().enters===1&&f.metrics().clicks===0&&f.sent.length===1,"single Enter fallback when no Send exists");
 f=await run({disabled:true,stopAt:10000});assert(f.metrics().enters===0&&f.metrics().clicks===0&&f.sent.length===0,"disabled site Send not bypassed");
 f=await run({fail:true,stopAt:10000});assert(f.metrics().clicks===1&&f.metrics().enters===0&&f.sent.length===0,"uncertain click never blindly duplicated");
 f=await run({finish:1,busyUntil:5000});assert(f.sent.length===1&&f.metrics().now>=9000,"waits for active generation");
 const events=[];let inputValue="";
 class Textarea{get value(){return inputValue}set value(v){inputValue=v}focus(){}dispatchEvent(e){events.push(e)}}
 class Event{constructor(type,opts){this.type=type;Object.assign(this,opts)}}
 const doc={querySelectorAll:()=>[],addEventListener(){},createRange(){return {selectNodeContents(){}}},execCommand:()=>true};
 const win={HTMLTextAreaElement:Textarea,Event,InputEvent:Event,KeyboardEvent:Event,getSelection:()=>({removeAllRanges(){},addRange(){}}),location:{pathname:"/"}};
 const page=createChatPage({document:doc,window:win});
 const ta=new Textarea();ta.tagName="TEXTAREA";page.write(ta,"line 1\nline 2");
 assert(ta.value==="line 1\nline 2"&&events.length===2&&events[1].composed===true,"textarea emits both original input events");
 events.length=0;page.write({tagName:"DIV",focus(){},dispatchEvent:e=>events.push(e)},"contenteditable");
 assert(events.length===1&&events[0].inputType==="insertText"&&events[0].composed===true,"contenteditable emits composed native input event");
 return results;
}
runLoopTests(createLoop,createChatPage).then(r=>{for(const n of r)console.log("PASS "+n);console.log(r.length+" checks passed")}).catch(e=>{console.error(e);process.exitCode=1});
