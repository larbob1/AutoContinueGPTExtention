const fs=require('node:fs');
const path=require('node:path');
function testPanel(source) {
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const i=source.indexOf('  const panelStyles ='),j=source.indexOf('  const shadow =',i);
  assert(i>=0&&j>i,'panel implementation missing');
  const harness=new Function(`
    let writes=0, mounts=0, state={enabled:true,count:7}, observer;
    const css=new Map();
    const host={parentNode:null,hidden:false,state,style:{
      getPropertyValue:k=>css.get(k)?.[0]||'',
      getPropertyPriority:k=>css.get(k)?.[1]||'',
      setProperty(k,v,p){css.set(k,[v,p]);writes++;}
    }};
    const root=()=>({append(node){node.parentNode=this;mounts++;}});
    const document={documentElement:root()};
    class MutationObserver {
      constructor(cb){this.cb=cb;this.targets=[];observer=this;}
      disconnect(){this.targets=[];}
      observe(target,opts){this.targets.push([target,opts]);}
    }
    `+source.slice(i,j)+`
    startPanelMonitor();
    return {host,state,document,root,ensurePanel,fire:()=>observer.cb(),stats:()=>({writes,mounts,targets:observer.targets})};
  `);
  const h=harness(), initial=h.stats();
  assert(h.host.parentNode===h.document.documentElement,'initial mount missing');
  assert(initial.targets.length===3,'observer targets missing');
  h.host.parentNode=null;h.fire();
  assert(h.host.parentNode===h.document.documentElement,'removed panel not restored');
  assert(h.host.state===h.state&&h.state.enabled&&h.state.count===7,'active state reset');
  const old=h.document.documentElement;h.document.documentElement=h.root();h.fire();
  assert(h.host.parentNode===h.document.documentElement,'root replacement not restored');
  assert(!h.stats().targets.some(([target])=>target===old),'observer still attached to old root');
  h.host.hidden=true;h.host.style.setProperty('display','none','important');h.fire();
  assert(!h.host.hidden&&h.host.style.getPropertyValue('display')==='block','hidden panel not restored');
  const stable=h.stats();h.fire();h.ensurePanel();
  assert(h.stats().writes===stable.writes&&h.stats().mounts===stable.mounts,'stable panel causes repeated mutations');
  h.host.parentNode=null;h.ensurePanel();
  assert(h.host.parentNode===h.document.documentElement,'poll fallback not restored');
  return ['initial mount','detached host','active state preserved','root replacement','observer retarget','hidden/style reset','idempotent observer','poll fallback'];
}
const results=testPanel(fs.readFileSync(path.join(__dirname,'..','content.js'),'utf8'));
for(const name of results) console.log('PASS '+name);
console.log(results.length+' panel regression checks passed');
