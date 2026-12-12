"use strict";
const {validateSettings,validatePreset,controls,MARKUP}=require("../panel.js");
function tests(validateSettings,validatePreset,controls,markup){
 const out=[];const check=(n,v)=>{if(!v)throw Error(n);out.push(n)};
 const valid={startingPrompt:"start",repeatingPrompt:"continue",replaceDraft:false};
 check("settings preserve multiline text",validateSettings({...valid,startingPrompt:"a\nb"}).startingPrompt==="a\nb");
 check("replacement explicit",validateSettings({...valid,replaceDraft:true}).replaceDraft===true);
 const rejects=(f,v)=>{try{f(v);return false}catch{return true}};
 check("blank starter rejected",rejects(validateSettings,{...valid,startingPrompt:" "}));
 check("blank repeat rejected",rejects(validateSettings,{...valid,repeatingPrompt:" "}));
 check("preset name trimmed",validatePreset({name:" Test ",prompt:"Go"}).name==="Test");
 check("empty name rejected",rejects(validatePreset,{name:"",prompt:"Go"}));
 check("empty prompt rejected",rejects(validatePreset,{name:"Test",prompt:""}));
 check("unready cannot enable",!controls({validSettings:true}).enable);
 check("saved settings allow enable",controls({ready:true,validSettings:true}).enable);
 check("dirty settings block enable",!controls({ready:true,validSettings:true,dirty:true}).enable);
 check("valid dirty settings save",controls({ready:true,validSettings:true,dirty:true}).saveSettings);
 check("running locks edits",!controls({ready:true,enabled:true}).edit);
 check("stop remains available during pending action",controls({ready:true,enabled:true,pending:true}).stop);
 check("preset delete needs selection",!controls({ready:true}).deletePreset);
 check("preset save needs valid data",controls({ready:true,validPreset:true}).savePreset);
 check("responsive width",markup.includes("min(460px,calc(100vw - 28px))"));
 const ids=[...markup.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
 check("unique control ids",new Set(ids).size===ids.length);
 check("all label targets exist",[...markup.matchAll(/\bfor="([^"]+)"/g)].every(x=>ids.includes(x[1])));
 return out;
}
const results=tests(validateSettings,validatePreset,controls,MARKUP);console.log(`${results.length} panel contract tests passed`);
