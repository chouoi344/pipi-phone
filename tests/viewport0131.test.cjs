// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
test('viewport batches keyboard resize events, skips unchanged sizes and preserves pinch zoom',()=>{
  const writes=[],frames=[],events={},viewport={height:844,offsetTop:0,scale:1,addEventListener(name,fn){events[name]=fn;}};
  let captures=0,restores=0;
  const view={querySelector:()=>null};
  const document={documentElement:{dataset:{},scrollTop:0,style:{setProperty:(name,value)=>writes.push([name,value])}},body:{scrollTop:0},activeElement:null,addEventListener(name,fn){events['document:'+name]=fn;}};
  const flush=()=>{while(frames.length)frames.shift()();};
  const context={window:{visualViewport:viewport,scrollTo(){},addEventListener(name,fn){events['window:'+name]=fn;}},document,view,innerWidth:390,innerHeight:844,isEditableField:()=>false,setTimeout:()=>0,clearTimeout(){},scheduleFocusReveal(){},clearFocusRevealTimers(){},requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},captureChatLayout(){captures++;return {};},restoreChatLayout(){restores++;}};
  vm.runInNewContext(source.slice(source.indexOf('  const viewport=window.visualViewport;'),source.indexOf('sizeViewport();',source.indexOf('  const viewport=window.visualViewport;'))+'sizeViewport();'.length),context);
  assert.equal(writes.length,2);
  viewport.height=460;events.resize();events.scroll();events['window:resize']();assert.equal(frames.length,1);
  flush();assert.deepEqual(writes.slice(-2),[['--app-height','460px'],['--viewport-top','0px']]);
  events.resize();flush();assert.equal(writes.length,4);
  viewport.scale=2;viewport.height=230;viewport.offsetTop=90;events.resize();flush();assert.equal(writes.length,4);
  // Dismissal must restore the shell even while Safari retains a non-1 scale.
  viewport.height=422;events.resize();flush();
  assert.deepEqual(writes.slice(-2),[['--app-height','844px'],['--viewport-top','0px']]);
  viewport.height=230;events['document:focusin']();flush();
  assert.deepEqual(writes.slice(-2),[['--app-height','460px'],['--viewport-top','0px']]);
  // Restoring the page from browser history must also refresh a stale height.
  viewport.height=422;events['window:pageshow']();flush();
  assert.deepEqual(writes.slice(-2),[['--app-height','844px'],['--viewport-top','0px']]);
  viewport.scale=1;viewport.height=844;viewport.offsetTop=0;events['document:focusout']();flush();
  assert.deepEqual(writes.slice(-2),[['--app-height','844px'],['--viewport-top','0px']]);assert.equal(captures,5);assert.equal(restores,5);
});

test('Android follows native resizing and falls back only when the visual viewport alone shrinks',()=>{
  const events={},viewport={height:844,offsetTop:0,scale:1,addEventListener(name,fn){events[name]=fn;}};
  const styles={},dataset={pipiAndroid:'true',pipiImeResized:'true'};
  const context={window:{visualViewport:viewport,scrollTo(){},addEventListener(){}},document:{documentElement:{dataset,scrollTop:0,style:{setProperty:(k,v)=>styles[k]=v}},body:{scrollTop:0},activeElement:null,addEventListener(){}},view:{querySelector:()=>null},innerWidth:390,innerHeight:844,isEditableField:()=>false,setTimeout:()=>0,clearTimeout(){},scheduleFocusReveal(){},clearFocusRevealTimers(){},requestAnimationFrame(){},captureChatLayout(){},restoreChatLayout(){}};
  const start=source.indexOf('  const viewport=window.visualViewport;');
  vm.runInNewContext(source.slice(start,source.indexOf('sizeViewport();',start)+15),context);
  viewport.height=460;context.sizeViewport();assert.equal(dataset.pipiImeFallback,'true');assert.equal(styles['--app-height'],'460px');assert.equal(dataset.pipiKeyboardCompact,'true');
  context.innerHeight=480;viewport.height=340;dataset.pipiKeyboardOpen='true';context.sizeViewport();assert.equal(dataset.pipiImeFallback,undefined);assert.equal(styles['--app-height'],'480px');
  context.innerHeight=viewport.height=844;dataset.pipiKeyboardOpen='false';context.sizeViewport();assert.equal(dataset.pipiKeyboardCompact,undefined);assert.equal(dataset.pipiSoftKeyboard,undefined);
});
