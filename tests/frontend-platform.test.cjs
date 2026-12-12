// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/web/core/native-bridge.js'),'utf8');
function bridge({android=false,verified=false,injected}={}){
  const events=[],prompts=[],properties=new Map(),handlers=new Map(),stages=[];
  const window={PipiNativeHost:injected,__pipiKeepalive:true,dispatchEvent:event=>events.push(event.type),addEventListener:(type,callback)=>handlers.set(type,callback),
    PipiAndroidPage:{back(...args){stages.push(args);return true;}},prompt:(...args)=>{prompts.push(args);return 'ok';}};
  const root={dataset:{skin:'classic'},style:{setProperty:(key,value)=>properties.set(key,value)}};
  const document={querySelector:selector=>verified?{content:selector.includes('compat')?'1':'issued-document-token'}:null,documentElement:root};
  vm.runInNewContext(source,{window,document,navigator:{userAgent:android?'Chrome/83 PipiPhoneAndroid/1.0':'Mozilla/5.0 iPhone Safari/604.1'},Event,CustomEvent,setTimeout,clearTimeout});
  return {host:window.PipiNativeHost,events,prompts,properties,root,handlers,stages};
}
test('iOS Safari keeps the browser path and unsupported native commands do no work',async()=>{
  const f=bridge();assert.equal(f.host.platform,'web');assert.ok(Object.values(f.host.capabilities).every(value=>value===false));
  assert.equal(f.host.voiceCapture('start'),false);assert.equal(f.host.haptic('light'),false);assert.equal(await f.host.setAudioRoute('earpiece'),false);assert.equal(f.host.compressMedia({}),false);assert.equal(f.prompts.length,0);
});
test('Android UA alone cannot open a native session or record',()=>{
  const f=bridge({android:true});assert.equal(f.host.platform,'android');assert.equal(f.host.connectAndroidSession(()=>true),false);assert.equal(f.host.voiceCapture('start'),false);assert.equal(f.events.length,0);
});
test('verified Android reuses the issued recording token, negotiates capabilities and acknowledges port actions',async()=>{
  const f=bridge({android:true,verified:true}),commands=[];
  assert.equal(f.host.connectAndroidSession(command=>{commands.push(JSON.parse(JSON.stringify(command)));return true;}),true);
  assert.deepEqual(f.events,['pipi:native-resume']);
  assert.deepEqual(commands,[{action:'native-info'}]);
  assert.equal(f.host.voiceCapture('finish'),'ok');assert.deepEqual(f.prompts,[['pipi-recording:issued-document-token','finish']]);
  assert.equal(f.host.haptic('selection'),false);
  assert.equal(f.host.receiveAndroidEvent({event:'host-capabilities',haptics:true,keyboardInsets:true,audioRoute:true,mediaCompress:true}),true);
  assert.deepEqual(commands.at(-1),{action:'skin',skin:'classic'});
  f.root.dataset.skin='waterdrop';f.handlers.get('pipi:skin-change')();
  assert.deepEqual(commands.at(-1),{action:'skin',skin:'waterdrop'});
  assert.equal(f.host.haptic('selection'),true);
  assert.deepEqual(commands.at(-1),{action:'haptic',style:'selection'});
  assert.equal(f.host.receiveAndroidEvent({event:'insets',open:true,top:24,bottom:0,left:4,right:8}),true);
  assert.equal(f.properties.get('--pipi-system-top'),'24px');assert.equal(f.root.dataset.pipiKeyboardOpen,'true');
  assert.equal(f.host.receiveAndroidEvent({event:'back',stage:'commit',progress:1,edge:'right',id:33}),true);
  assert.deepEqual(f.stages,[['commit',1,'right']]);assert.deepEqual(commands.at(-1),{action:'back-result',id:33,handled:true});
  const play=f.host.playVoice('/api/media/ref.wav','voice');
  const receipt={requestId:commands.at(-1).requestId,result:'ok'};
  assert.match(receipt.requestId,/^n[0-9]+$/);assert.equal(f.host.receiveAndroidEvent(receipt),true);assert.equal(await play,true);
  assert.equal(f.host.receiveAndroidEvent({event:'recording-level',level:.5}),true);assert.equal(f.host.recordingLevel,.5);
  const pending=f.host.pauseVoice('voice');
  f.host.disconnectAndroidSession();assert.equal(f.host.receiveAndroidEvent({event:'resume'}),false);
  assert.equal(await pending,false);assert.equal(f.host.haptic('selection'),false);assert.equal(f.host.recordingLevel,0);
});
test('a future iOS native host keeps the same contract without being replaced by a web adapter',()=>{
  const injected={version:1,platform:'ios',capabilities:{haptics:true,keyboardInsets:true,edgeSwipe:true,voiceCapture:true,audioRoute:true,mediaCompress:true,notifications:true}};
  assert.equal(bridge({injected}).host,injected);
});
test('原生系统栏和返回能力经协商启用，去重并在端口重新连接后重新同步',()=>{
  const f=bridge({android:true,verified:true}),commands=[];
  const send=command=>{commands.push(JSON.parse(JSON.stringify(command)));return true;};
  const sync=()=>{f.host.setStatusBar(true);f.host.setCanBack(false);};
  const capabilities={event:'host-capabilities',statusBar:true,canBack:true};
  f.host.connectAndroidSession(send);sync();
  assert.deepEqual(commands,[{action:'native-info'}]);
  f.host.receiveAndroidEvent(capabilities);sync();sync();
  assert.deepEqual(commands.slice(2),[{action:'status-bar',lightIcons:true},{action:'can-back',canBack:false}]);
  f.host.setStatusBar(false);f.host.setCanBack(true);
  assert.deepEqual(commands.slice(-2),[{action:'status-bar',lightIcons:false},{action:'can-back',canBack:true}]);
  f.host.disconnectAndroidSession();sync();
  f.host.connectAndroidSession(send);f.host.receiveAndroidEvent(capabilities);f.host.setStatusBar(false);f.host.setCanBack(true);
  assert.deepEqual(commands.slice(-2),[{action:'status-bar',lightIcons:false},{action:'can-back',canBack:true}]);
  assert.equal(commands.length,10);
  f.host.setStatusBar(true,true);f.host.setStatusBar(true,true);f.host.setStatusBar(true);
  assert.equal(commands.length,12);
  assert.deepEqual(commands.slice(-2),[{action:'status-bar',lightIcons:true,lightNavigationIcons:true},{action:'status-bar',lightIcons:true}]);
});
test('one source snapshot contains core scripts and the shipped Pipi install icons',async()=>{
  const built=await require('../lib/android-assets.cjs').compile(undefined,{dev:true});
  for(const name of ['native-bridge','view-stack','overlay-stack'])assert.ok(built.files.has('/core/'+name+'.js'),name);
  const manifest=JSON.parse(built.files.get('/manifest.webmanifest').bytes),sharp=require('sharp');
  assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'/');
  for(const icon of [...manifest.icons,{src:'/icons/apple-touch-icon.png',sizes:'180x180'}]){
    const metadata=await sharp(built.files.get(icon.src).bytes).metadata();assert.equal(metadata.width,Number(icon.sizes.split('x')[0]));assert.equal(metadata.height,metadata.width);
  }
  assert.doesNotMatch(built.files.get('/index.html').bytes.toString(),/src="\/ui-motion\.js/);
});
test('Moments keeps all 150 items and only starts paging when the timeline exceeds 150',()=>{
  let state={profile:{name:'我'},roles:[],moments:[],momentNotifications:[]};
  const window={Pipi:{getState:()=>state,esc:value=>String(value).replaceAll('"','&quot;'),avatar:()=>'<span class="avatar"></span>'},PipiMomentVisibility:{allows:()=>true}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/features.js'),'utf8'),{window,document:{querySelector:()=>null},clearTimeout,Date,Map,WeakMap,Set});
  for(const count of [150,151,215]){
    state.moments=Array.from({length:count},(_,i)=>({id:'moment-'+i,authorId:'me',content:'动态 '+i,createdAt:Date.now()-i*1000,likes:[],comments:[]}));
    const html=window.PipiFeatures.render('moments');assert.equal((html.match(/data-moment-id=/g)||[]).length,150);assert.equal(html.includes('data-moment-more'),count>150);
    const own=window.PipiFeatures.render('moments',{roleId:'me'});assert.equal((own.match(/data-album-moment=/g)||[]).length,150);assert.equal(own.includes('data-moment-more'),count>150);
  }
});
