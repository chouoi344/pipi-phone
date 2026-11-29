// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/ui-motion.js'),'utf8');
function productFunction(name){
  const start=source.indexOf('  function '+name+'('),next=/\n  function /.exec(source.slice(start+1));
  assert.ok(start>=0&&next,name);return source.slice(start,start+1+next.index);
}
function node(){
  const events=new Map(),attributes=new Map();
  return {dataset:{},text:'原草稿',top:0,images:[],attributes,classList:{contains:name=>(attributes.get('class')||'').split(/\s+/).includes(name)},getAttribute:name=>attributes.get(name)??null,
    addEventListener(type,listener){if(!events.has(type))events.set(type,[]);events.get(type).push(listener);},
    fire(type){for(const listener of events.get(type)||[])listener();},getAnimations:()=>[]};
}
function fixture(){
  const view=node(),overlay=node(),html=node(),body=node(),fonts=node(),window=node(),timers=new Map(),idles=new Map(),frames=new Map(),observers=[];
  view.dataset.route='chat';view.attributes.set('class','view');html.attributes.set('data-skin','classic');
  let serial=0,captures=0,clock=0;
  window.innerWidth=390;window.innerHeight=844;window.visualViewport=node();window.requestIdleCallback=fn=>{idles.set(++serial,fn);return serial;};window.cancelIdleCallback=id=>idles.delete(id);
  const document={documentElement:html,body,fonts,hidden:false,getElementById:id=>id==='view'?view:overlay,addEventListener:window.addEventListener.bind(window)};
  const context=vm.createContext({window,document,Map,Set,Number,JSON,Promise,performance:{now:()=>++clock},
    MutationObserver:class{constructor(callback){this.callback=callback;this.records=[];observers.push(this);}observe(target,options){this.target=target;this.options=options;}takeRecords(){const records=this.records;this.records=[];return records;}},
    setTimeout:fn=>{timers.set(++serial,fn);return serial;},clearTimeout:id=>timers.delete(id),
    requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial;},cancelAnimationFrame:id=>frames.delete(id),
    capturePreview(root){captures++;const images=root.images.map(image=>Object.assign(node(),image)),text=root.text,top=root.top;return {node:{text,top,skin:html.attributes.get('data-skin'),images,querySelectorAll:()=>images},restore(){},matchesLive:live=>live.top===top&&live.text===text,metrics:{captureMs:5}};}
  });
  const declarations=source.slice(source.indexOf('  const previews ='),source.indexOf('  function changedPreview'));
  const names=['changedPreview','invalidatePreviews','queuePreviewInvalidation','drainPreviewChanges','previewViewport','rememberPreview','takePreview','schedulePreviewWarm','previewRendered','clearPreviews','storedPreview','bindPreviewCache'];
  vm.runInContext(declarations+names.map(productFunction).join('\n')+`\nbindPreviewCache();globalThis.api={
    render:route=>previewRendered(previewView,route),take:key=>takePreview(previewView,key),stored:storedPreview,remember:rememberPreview,clear:clearPreviews,
    dataChanged(){previewReady=false;invalidatePreviews(true);},inspect:()=>({size:previews.size,keys:[...previews.keys()],...previewCounts})
  };`,context);
  const key=JSON.stringify(['chat','one']);context.api.render({name:'chat',arg:'one'});
  const flush=()=>{for(let i=0;i<10&&(timers.size||idles.size||frames.size);i++){for(const [id,fn]of [...frames]){frames.delete(id);fn();}for(const [id,fn]of [...timers]){timers.delete(id);fn();}for(const [id,fn]of [...idles]){idles.delete(id);fn();}}assert.equal(timers.size+idles.size+frames.size,0);};
  return {api:context.api,view,html,window,fonts,key,flush,frames,captures:()=>captures,mutate(target,record){observers.find(observer=>observer.target===target).callback([{target,...record}]);},queue(target,record){observers.find(observer=>observer.target===target).records.push({target,...record});}};
}

test('mutation bursts schedule one frame and a synchronous gesture drains it before using a stale preview',()=>{
  const f=fixture();f.flush();for(let i=0;i<30;i++){f.view.text='即时消息'+i;f.mutate(f.view,{type:'characterData'});}assert.equal(f.frames.size,1);const current=f.api.take(f.key);assert.equal(current.metrics.cache,'miss');assert.equal(current.node.text,'即时消息29');assert.equal(f.frames.size,0);f.flush();assert.equal(f.captures(),2);
});

test('a settled page uses its already-cropped preview without another copy; both consumers share the two-item limit',()=>{
  const f=fixture();f.flush();assert.equal(f.captures(),1);
  const first=f.api.take(f.key),second=f.api.take(f.key);assert.equal(first.node,second.node);assert.equal(first.metrics.cache,'hit');assert.equal(first.metrics.captureMs,0);assert.equal(first.metrics.warmedCaptureMs,5);assert.equal(f.captures(),1);
  f.api.remember('previous',first);f.api.remember('older',second);assert.equal(f.api.inspect().size,2);assert.ok(!f.api.inspect().keys.includes(f.key));
});

test('continuous input and scrolling do no copying; an immediate return uses the fresh draft and position',()=>{
  const f=fixture();f.flush();
  for(let i=0;i<30;i++){f.view.text='正在写'+i;f.view.top=i*100;f.view.fire('input');f.view.fire('scroll');}
  assert.equal(f.captures(),1);const latest=f.api.take(f.key);assert.equal(latest.metrics.cache,'miss');assert.equal(latest.node.text,'正在写29');assert.equal(latest.node.top,2900);assert.equal(f.captures(),2);
  f.flush();assert.equal(f.captures(),2,'the fresh fallback already satisfies the scheduled warm');
});

test('a DOM change queued before its observer callback cannot reuse an old preview',()=>{
  const f=fixture();f.flush();f.view.text='刚收到的正文';f.queue(f.view,{type:'characterData'});
  const latest=f.api.take(f.key);assert.equal(latest.metrics.cache,'miss');assert.equal(latest.node.text,'刚收到的正文');
});

test('skin changes, viewport changes and font completion invalidate both cached pages',()=>{
  const f=fixture();f.flush();f.api.remember('previous',f.api.take(f.key));
  f.html.attributes.set('data-skin','waterdrop');f.queue(f.html,{type:'attributes',attributeName:'data-skin',oldValue:'classic'});
  const waterdrop=f.api.take(f.key);assert.equal(waterdrop.metrics.cache,'miss');assert.equal(waterdrop.node.skin,'waterdrop');assert.equal(f.api.inspect().size,1);
  f.window.fire('resize');assert.equal(f.api.inspect().size,0);f.flush();assert.equal(f.api.inspect().size,1);
  f.fonts.fire('loadingdone');assert.equal(f.api.inspect().size,0);
});

test('cosmetic navigation classes keep a valid preview while a changed root style invalidates it',()=>{
  const f=fixture();f.flush();f.view.attributes.set('class','view ui-nav-animating navigation-entering');f.queue(f.view,{type:'attributes',attributeName:'class',oldValue:'view'});
  assert.equal(f.api.take(f.key).metrics.cache,'hit');
  f.view.attributes.set('style','--frame-top-bg:blue');f.queue(f.view,{type:'attributes',attributeName:'style',oldValue:null});assert.equal(f.api.take(f.key).metrics.cache,'miss');
});

test('a resized viewport cannot use either cached page before its resize event is delivered',()=>{
  const f=fixture();f.flush();f.api.remember('previous',f.api.take(f.key));f.window.innerWidth=430;
  assert.equal(f.api.stored('previous'),undefined);assert.equal(f.api.inspect().size,0);
  assert.equal(f.api.take(f.key).metrics.cache,'miss');assert.equal(f.api.inspect().size,1);
});

test('a scroll or control property changed before its event uses a fresh copy',()=>{
  const f=fixture();f.flush();f.view.top=800;const scroll=f.api.take(f.key);
  assert.equal(scroll.metrics.cache,'miss');assert.equal(scroll.node.top,800);
  f.view.text='尚未发事件的新草稿';const draft=f.api.take(f.key);
  assert.equal(draft.metrics.cache,'miss');assert.equal(draft.node.text,'尚未发事件的新草稿');
});

test('new state waits for the actual redraw; account cleanup cannot warm a signed-out page',()=>{
  const f=fixture();f.flush();f.api.dataChanged();f.view.text='旧画面';f.flush();assert.equal(f.api.inspect().size,0);
  assert.equal(f.api.take(f.key).metrics.cache,'miss');assert.equal(f.api.inspect().size,0);
  f.view.text='新画面';f.api.render({name:'chat',arg:'one'});f.flush();assert.equal(f.api.take(f.key).node.text,'新画面');
  f.api.clear();f.flush();assert.equal(f.api.inspect().size,0);
});

test('media completion expires a preview; a late event from an evicted copy cannot expire the replacement',()=>{
  const f=fixture();f.view.images=[{complete:false}];f.flush();const old=f.api.take(f.key);
  old.node.images[0].fire('load');assert.equal(f.api.inspect().size,0);
  f.view.images=[{complete:true}];f.view.text='图片已就绪';const fresh=f.api.take(f.key);old.node.images[0].fire('error');assert.equal(f.api.inspect().size,1);assert.equal(f.api.take(f.key).node,fresh.node);
});

test('warming waits for finite animations and consumes the settled page after they finish',async()=>{
  const f=fixture();let finish;const animation={playState:'running',effect:{getComputedTiming:()=>({endTime:260})},finished:new Promise(resolve=>{finish=resolve;})};f.view.getAnimations=()=>[animation];
  f.flush();assert.equal(f.captures(),0);animation.playState='finished';finish();await Promise.resolve();await Promise.resolve();await Promise.resolve();f.flush();assert.equal(f.captures(),1);assert.equal(f.api.take(f.key).metrics.cache,'hit');
});
