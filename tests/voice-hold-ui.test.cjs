'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/voice-hold.js'),'utf8'),turn=()=>new Promise(resolve=>setImmediate(resolve));
class Element extends EventTarget {
  constructor(){super();this.children=[];this.dataset={};this.attributes={};this.classes=new Set();this.classList={add:value=>this.classes.add(value),remove:value=>this.classes.delete(value),toggle:(value,on)=>on?this.classes.add(value):this.classes.delete(value)};this.style={setProperty(){}};}
  set innerHTML(value){this.markup=value;this.parts={'.vg-wave':new Element(),'.vg-targets':new Element(),'.vg-release-hint':new Element(),'.vg-time':new Element(),'[data-mode="text"]':new Element()};this.parts['.vg-targets'].getBoundingClientRect=()=>({top:590,bottom:670});}
  querySelector(selector){return this.parts[selector];}
  append(node){this.children.push(node);node.parent=this;}
  remove(){this.parent.children=this.parent.children.filter(node=>node!==this);}
  setAttribute(name,value){this.attributes[name]=value;}
  setPointerCapture(id){this.capture=id;}
  hasPointerCapture(id){return this.capture===id;}
  releasePointerCapture(){delete this.capture;}
}
function event(type,properties={}){const e=new Event(type,{cancelable:true});Object.assign(e,{isPrimary:true,button:0,pointerId:1,clientX:190,clientY:780,...properties});return e;}
function fixture({begin=async()=>({stop:async()=>{}}),vibrate}={}){
  const button=new Element(),host=new Element(),window=new EventTarget(),document=new EventTarget(),calls=[],errors=[],frames=new Map(),clocks=new Map();let sequence=0,at=1000;
  host.getBoundingClientRect=()=>({left:0,right:390,top:0,bottom:844,width:390,height:844});document.createElement=()=>new Element();document.hidden=false;
  const navigator=vibrate===null?{}:{vibrate:value=>{calls.push(value);return vibrate?vibrate(value):true;}};
  vm.runInNewContext(source,{window,document,navigator,AbortController,console,Date:{now:()=>at},setTimeout,clearTimeout,setInterval:fn=>{clocks.set(++sequence,fn);return sequence;},clearInterval:id=>clocks.delete(id),requestAnimationFrame:fn=>{frames.set(++sequence,fn);return sequence;},cancelAnimationFrame:id=>frames.delete(id)});
  window.PipiVoiceHold.bind({button,host,begin,onError:error=>errors.push(error)});
  return {button,host,window,document,calls,errors,clocks,advance:ms=>{at+=ms;for(const tick of clocks.values())tick();},down:()=>button.dispatchEvent(event('pointerdown')),move:(x,y)=>window.dispatchEvent(event('pointermove',{clientX:x,clientY:y})),cancel:()=>window.dispatchEvent(event('pointercancel')),up:()=>window.dispatchEvent(event('pointerup'))};
}
test('recording haptic waits for the actual recorder and never fires after a cancelled permission request',async()=>{
  let allow;const f=fixture({begin:()=>new Promise(resolve=>allow=resolve)});f.down();assert.deepEqual(f.calls,[]);allow({stop:async()=>{}});await turn();assert.deepEqual(f.calls,[12]);f.cancel();
  let late;const cancelled=fixture({begin:()=>new Promise(resolve=>late=resolve)});cancelled.down();cancelled.cancel();late({stop:async()=>{}});await turn();assert.deepEqual(cancelled.calls,[]);
  const denied=fixture({begin:async()=>null});denied.down();await turn();assert.deepEqual(denied.calls,[]);
});
test('only the first entry into cancel vibrates per real recording',async()=>{
  const f=fixture();f.down();await turn();assert.deepEqual(f.calls,[12]);f.move(20,600);f.move(20,600);f.move(190,780);f.move(20,600);assert.deepEqual(f.calls,[12,12]);f.cancel();
  f.down();await turn();f.move(20,600);assert.deepEqual(f.calls,[12,12,12,12]);f.cancel();
});
test('unavailable or policy-blocked vibration keeps recording and cancellation working',async()=>{
  for(const vibrate of [null,()=>false,()=>{const e=new Error('blocked');e.name='NotAllowedError';throw e;}]){
    const f=fixture({vibrate});f.down();await turn();f.move(20,600);assert.equal(f.host.children[0].dataset.mode,'cancel');f.cancel();assert.equal(f.host.children.length,0);assert.deepEqual(f.errors,[]);
  }
});



test('elapsed capsule shows recording time, turns amber at 50s and stops after cancellation',async()=>{
 const f=fixture();f.down();await turn();const surface=f.host.children[0],timer=surface.querySelector('.vg-time');assert.equal(timer.textContent,'00:00');f.advance(8000);assert.equal(timer.textContent,'00:08');f.advance(42000);assert.equal(timer.textContent,'00:50');assert.equal(timer.classes.has('is-ending'),true);f.cancel();assert.equal(f.clocks.size,0);
});

test('missing transcription config greys only its gesture target and recording remains usable',async()=>{
 let sent;const f=fixture({begin:async()=>({canTranscribe:false,stop:async mode=>sent=mode})});f.down();await turn();assert.equal(f.host.children[0].querySelector('[data-mode="text"]').classes.has('vg-unavailable'),true);f.up();await turn();assert.equal(sent,'voice');assert.equal(f.clocks.size,0);
});
test('negotiated native selection haptics replace the browser vibration fallback',async()=>{
 const f=fixture(),native=[];f.window.PipiNativeHost={haptic:style=>{native.push(style);return true;}};f.down();await turn();assert.deepEqual(native,['selection']);assert.deepEqual(f.calls,[]);f.cancel();
});
