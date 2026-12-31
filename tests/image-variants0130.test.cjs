// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {appSource,appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8'),part=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const mediaSource=appSource('media-upload'),mediaPart=(start,end)=>mediaSource.slice(mediaSource.indexOf(start),mediaSource.indexOf(end,mediaSource.indexOf(start)));
const original='/api/media/'+'a'.repeat(64)+'.png',thumb='/api/media/'+'b'.repeat(64)+'.jpg',model='/api/media/'+'c'.repeat(64)+'.jpg';
const turn=()=>new Promise(r=>setImmediate(r));
test('missing readiness or guide cannot send or retry an image, even from a ready display checkpoint',async()=>{
 for(const condition of ['guard','module','invalidStatus','disabled','checkpoint','empty','imageOnly','missingKey','speech','fallbackOnly']){
  let calls=0,menu;
  const f=sendFixture(()=>{calls++;}),ai=f.state.settings.ai;
  if(condition==='guard')f.needsChatModel=undefined;
  if(condition==='module')delete f.window.PipiChatReadiness;
  if(condition==='invalidStatus')f.window.PipiChatReadiness.status=false;
  if(condition==='imageOnly')ai.models[0].capabilities=['image'];
  if(condition==='missingKey')ai.sources[0].keySet=false;
  if(condition==='speech')ai.models[0].kind='tts';
  if(condition==='fallbackOnly')ai.assign={chat:'',chatFallbacks:[ai.models[0].id]};
  if(condition==='disabled')ai.models[0].enabled=false;
  if(condition==='checkpoint'){ai.assign={};ai.cachedChatReady=true;}
  if(condition==='empty')delete f.state.settings.ai;
  await f.sendMessage();
  assert.equal(f.composeImage,original);assert.equal(f.composeText,'照片说明');
  await f.sendSticker({id:'sticker',image:original});
  f.failedSends.set('old',{requestId:'old',roleId:'a',image:original});
  f.actionSheet=(_,actions)=>menu=actions;
  f.openFailedSend('old');await menu[0].run();
  assert.equal(f.failedSends.size,1);assert.equal(calls,0);
  vm.runInContext(appFunction('explainMissingModel','app'),f);
  let hint;f.toast=value=>hint=value;
  await f.sendMessage();assert.ok(hint);assert.equal(calls,0);
 }
});
test('losing readiness during image upload keeps a retryable item and sends no chat request',async()=>{
 let calls=0;
 const f=sendFixture(()=>calls++),upload=Promise.withResolvers();
 f.uploadImageData=()=>upload.promise;
 const sending=f.sendMessage();await turn();
 assert.equal(f.pendingSends.size,1);
 f.state.settings.ai.models[0].enabled=false;
 f.composeText='下一条';
 upload.resolve(original);
 assert.equal(await sending,false);
 assert.equal(calls,0);assert.equal(f.pendingSends.size,0);
 assert.equal(f.failedSends.size,1);
 const [item]=f.failedSends.values();
 assert.equal(item.image,original);assert.equal(item.text,'照片说明');
 assert.equal(f.composeText,'下一条');
});
test('chat reserves the measured image shape on first render before any browser decode',()=>{
 const scope=vm.createContext({chatImageSizes:new Map(),chatPreviewStatus:new Map(),safeImage:()=>true,esc:String,deps:{mediaThumbnails:false}});
 vm.runInContext(mediaPart('  function fitChatImage(','  function scheduleChatPreviewWarmup('),scope);
 const output=scope.chatImageMarkup({meta:{width:500,height:300}},original,'照片');
 assert.match(output,/data-photo-sized/);assert.match(output,/width="150" height="90"/);
});
function fixture({width=640,height=480,size=100,mime='image/png',pixel=[20,150,50,255],enabled=true,bitmapFailure=false,canvasFailure=false}={}){const source=new Blob([new Uint8Array(size)],{type:mime}),writes=[],variants=[],calls=[];let closed=0;
 const document={createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:Uint8ClampedArray.from(pixel)})}),toBlob(cb,mime,quality){variants.push({width:this.width,height:this.height,mime,quality});cb(canvasFailure?null:new Blob(['variant'],{type:mime}));}})};
 const nativeEvents={},scope=vm.createContext({window:{PipiNativeHost:{on:(type,callback)=>{nativeEvents[type]=callback;}}},sessionScope:'scope-a',authEpoch:1,Blob,Uint8Array,Math,Promise,Set,imageVariants:enabled,document,readImage:async()=>source,uploadMedia:async blob=>{writes.push(blob);return writes.length===1?(mime==='image/jpeg'?original.replace('.png','.jpg'):original):writes.length===2?thumb:model;},createImageBitmap:async()=>{if(bitmapFailure)throw new Error('decode');return {width,height,close(){closed++;}};},thumbnailAttempts:new Set(),state:{messages:[]},safeImage:()=>true,api:async(route,body)=>{calls.push({route,body});return {};},setState(){}});
 scope.readBlobData=scope.uploadMedia;linkAppDependencies(scope);scope.nativePickedImage=null;
 vm.runInContext(appFunction('detectAnimatedImage','media-upload'),scope);
 vm.runInContext(mediaPart('  async function imageVariant(','  function chooseComposerFiles('),scope);return {scope,source,writes,variants,calls,nativeEvents,closed:()=>closed};}

test('native gallery dimensions are consumed once for the matching file in its current account',async()=>{
 const f=fixture(),name='12345678-1234-1234-1234-123456789abc.jpg';f.source.slice=()=>{throw Error('fallback byte scan');};
 f.nativeEvents['media-compressed']({name,width:4000,height:3000});assert.equal((await f.scope.prepareChatImage({name})).modelImage,model);
 await assert.rejects(f.scope.prepareChatImage({name}),/fallback byte scan/);
 for(const mismatch of ['file','account']){f.nativeEvents['media-compressed']({name,width:4000,height:3000});if(mismatch==='account')f.scope.sessionScope='scope-b';await assert.rejects(f.scope.prepareChatImage({name:mismatch==='file'?'another.png':name}),/fallback byte scan/);}
});

test('variants: small colorful PNG with transparency keeps its original and alpha-capable preview',async()=>{const f=fixture({pixel:[0,0,0,0,20,150,50,255]}),result=await f.scope.prepareChatImage({});assert.equal(result.image,original);assert.equal(result.thumb,thumb);assert.equal(result.modelImage,undefined);assert.equal(f.writes[0],f.source);assert.deepEqual(f.variants,[{width:320,height:240,mime:'image/webp',quality:.78}]);assert.equal(f.closed(),1);});
test('variants: an opaque PNG uses a compact JPEG thumbnail',async()=>{const f=fixture();await f.scope.prepareChatImage({});assert.equal(f.variants[0].mime,'image/jpeg');});
test('variants: an opaque JPEG stays JPEG in its thumbnail',async()=>{const f=fixture({mime:'image/jpeg'});await f.scope.prepareChatImage({});assert.equal(f.variants[0].mime,'image/jpeg');});
test('variants: an entirely black or transparent preview leaves the original available',async()=>{
 for(const pixel of [[0,0,0,255],[0,0,0,0]]){
  const f=fixture({pixel});const result=await f.scope.prepareChatImage({});
  assert.equal(result.image,original);assert.equal(result.thumb,undefined);assert.deepEqual(f.writes,[f.source]);
 }
});
test('stored thumbnails fall back to the original when the device cannot read pixels',()=>{
 const f=fixture();
 f.scope.document.createElement=()=>({getContext:()=>({drawImage(){},getImageData(){throw new Error('pixel read failed');}})});
 assert.equal(f.scope.checkStoredThumbnail(imageElement(thumb)),false);
});
test('variants: long pictures get a 2048-pixel JPEG model copy at quality .88',async()=>{const f=fixture({width:4000,height:3000}),result=await f.scope.prepareChatImage({});assert.equal(result.modelImage,model);assert.deepEqual(f.variants[1],{width:2048,height:1536,mime:'image/jpeg',quality:.88});});
test('variants: a picture over 4 MB gets a model copy without upscaling',async()=>{const f=fixture({width:800,height:600,size:4*1024*1024+1});assert.equal((await f.scope.prepareChatImage({})).modelImage,model);assert.equal(f.variants[1].width,800);});
test('variants: exact 4 MB and 2560-pixel boundaries do not create a model copy',async()=>{const f=fixture({width:2560,height:1000,size:4*1024*1024});assert.equal((await f.scope.prepareChatImage({})).modelImage,undefined);});
test('variants: decode and canvas failures still return the uploaded untouched original',async()=>{for(const options of [{bitmapFailure:true},{canvasFailure:true}]){const f=fixture(options),result=await f.scope.prepareChatImage({});assert.equal(result.image,original);assert.equal(result.thumb,undefined);assert.equal(f.writes[0],f.source);}});
test('variants: old backend capability skips image decoding and additional uploads',async()=>{const f=fixture({enabled:false}),result=await f.scope.prepareChatImage({});assert.equal(result.image,original);assert.equal(f.writes.length,1);assert.equal(f.variants.length,0);});
function imageElement(source=original){return {isConnected:true,naturalWidth:640,naturalHeight:480,getAttribute:()=>source,closest:()=>({dataset:{bubble:'old-image'}})};}
test('backfill: loaded old images send one guarded thumbnail update across redraws',async()=>{const f=fixture();f.scope.state.messages=[{id:'old-image',type:'image',content:original}];await f.scope.backfillThumbnail(imageElement());await f.scope.backfillThumbnail(imageElement());assert.equal(f.calls.length,1);assert.equal(f.calls[0].route,'/api/chat/media/thumbnail');assert.equal(f.calls[0].body.messageId,'old-image');assert.equal(f.calls[0].body.originalImage,original);});
test('backfill: a failed update is not repeatedly attempted',async()=>{const f=fixture();f.scope.state.messages=[{id:'old-image',type:'image',content:original}];f.scope.api=async()=>{f.calls.push('failed');throw new Error('offline');};await f.scope.backfillThumbnail(imageElement());await f.scope.backfillThumbnail(imageElement());assert.equal(f.calls.length,1);});
test('backfill: a changed or deleted original stops a late thumbnail from attaching',async()=>{for(const remove of [false,true]){const f=fixture();f.scope.state.messages=[{id:'old-image',type:'image',content:original}];let finish;f.scope.uploadMedia=()=>new Promise(r=>finish=r);const task=f.scope.backfillThumbnail(imageElement());await turn();if(remove)f.scope.state.messages=[];else f.scope.state.messages[0].content=model;finish(thumb);await task;assert.equal(f.calls.length,0);}});
test('backfill: stickers and already-thumbnailed photos do not upload derivatives',async()=>{for(const meta of [{stickerId:'s1'},{thumb}]){const f=fixture();f.scope.state.messages=[{id:'old-image',type:'image',content:original,meta}];await f.scope.backfillThumbnail(imageElement());assert.equal(f.writes.length,0);}});
test('backfill: a preview source cannot be uploaded as the original derivative',async()=>{const f=fixture();f.scope.state.messages=[{id:'old-image',type:'image',content:original}];await f.scope.backfillThumbnail(imageElement(thumb));assert.equal(f.writes.length,0);assert.equal(f.calls.length,0);});
function sendFixture(api){const scope=vm.createContext({authEpoch:1,sessionWritable:()=>true,Map,Set,JSON,crypto:require('node:crypto').webcrypto,sending:false,imageVariants:true,composeImageMeta:{thumb,modelImage:model},composeComposing:false,recordingSession:null,composeText:'照片说明',composeImage:original,composeStickerId:'',quoteId:'',route:{name:'chat',arg:'a'},panel:'',roleById:()=>({id:'a'}),quotedMessage:()=>null,pendingSends:new Map(),pendingStickers:new Set(),failedSends:new Map(),drafts:new Map(),composerHistories:new Map(),chatScrolls:new Map(),composerSelection:{start:0,end:0},window:{PipiEngine:{resetActivity(){}}},updateComposer(){},uploadImageData:async x=>x,api,receiveState(){},toastEl:{},toast(){},refresh(){},persistChatDrafts(){},view:{querySelector:()=>null},document:{activeElement:null},rememberComposerEdit(){},syncComposerDraft(){}});
 require('./fixtures/app-source.cjs').installChatFixture(scope);require('./fixtures/app-source.cjs').installOutboxFixture(scope);
 vm.runInContext(part('  function needsChatModel(','  function modelGuide(')+part('  function canSendComposerDraft(','  function syncComposerControls(')+part('  function showPendingSend(','  async function retryMessage('),scope);return scope;}
test('draft variants: failed message keeps its image metadata and unchanged retry keeps the request ID',async()=>{const calls=[];let reject;const f=sendFixture((route,body)=>{calls.push(body);return calls.length===1?new Promise((_,r)=>reject=r):Promise.resolve({state:{}});});const task=f.sendMessage();await turn();reject(new Error('offline'));await task;assert.equal(f.composeImageMeta,null);const item=f.failedSends.get(calls[0].requestId);assert.equal(item.imageMeta.thumb,thumb);assert.equal(item.imageMeta.modelImage,model);let menu;f.actionSheet=(_,actions)=>menu=actions;f.openFailedSend(item.requestId);await menu[0].run();assert.equal(calls[1].requestId,calls[0].requestId);assert.equal(calls[1].thumb,thumb);assert.equal(calls[1].modelImage,model);});
test('draft variants: newer selected image keeps its own derivatives when an older send fails',async()=>{let reject;const f=sendFixture(()=>new Promise((_,r)=>reject=r));const task=f.sendMessage();await turn();f.composeImage=model;f.composeImageMeta={thumb:original};f.composeText='新图片说明';reject(new Error('offline'));await task;assert.equal(f.composeImage,model);assert.equal(f.composeImageMeta.thumb,original);assert.equal(f.composeImageMeta.modelImage,undefined);assert.equal(f.composeText,'新图片说明');const [item]=f.failedSends.values();assert.equal(item.text,'照片说明');assert.equal(item.imageMeta.thumb,thumb);assert.equal(item.image,original);});

test('v2.1 GIF upload keeps the original blob and never creates a frozen derivative',async()=>{const f=fixture({mime:'image/gif'}),result=await f.scope.prepareChatImage({});assert.equal(result.image,original);assert.equal(result.thumb,undefined);assert.equal(result.modelImage,undefined);assert.equal(f.writes.length,1);assert.equal(f.writes[0],f.source);assert.deepEqual(f.variants,[]);assert.equal(f.closed(),0);});

test('chat thumbnails offer 640px at 2x without changing their source, size or loading attributes',()=>{
 const scope=vm.createContext({chatImageSizes:new Map(),chatPreviewStatus:new Map(),safeImage:value=>typeof value==='string'&&value.startsWith('/api/media/'),esc:String,deps:{mediaThumbnails:false}});
 vm.runInContext(mediaPart('  function fitChatImage(','  function scheduleChatPreviewWarmup('),scope);
 for(const prioritize of [false,true]){
  const output=scope.chatImageMarkup({meta:{thumb,width:500,height:300}},original,'照片',false,prioritize);
  assert.ok(output.includes('srcset="'+thumb+' 1x,'+original+'?thumb=640 2x"'));
  assert.ok(output.includes('src="'+thumb+'"'));assert.match(output,/data-media-preview="thumbnail"/);assert.match(output,/data-photo-sized/);
  assert.match(output,/width="150" height="90" style="width:150px;height:90px"/);assert.match(output,/decoding="async"/);
  assert.ok(output.includes(prioritize?'loading="eager" fetchpriority="high"':'loading="lazy"'));assert.doesNotMatch(output,/\bsizes=/);
 }
 for(const extension of ['jpg','jpeg','webp','PNG']){
  const image=original.replace('.png','.'+extension),output=scope.chatImageMarkup({meta:{thumb}},image,'照片');
  assert.ok(output.includes(image+'?thumb=640 2x'));
 }
});
test('stickers, GIFs, originals and signed or external URLs never get a thumbnail srcset',()=>{
 const scope=vm.createContext({chatImageSizes:new Map(),chatPreviewStatus:new Map(),safeImage:value=>typeof value==='string'&&value.startsWith('/api/media/'),esc:String,deps:{mediaThumbnails:false}});
 vm.runInContext(mediaPart('  function fitChatImage(','  function scheduleChatPreviewWarmup('),scope);
 for(const [image,meta,sticker] of [
  [original,{thumb},true],[original.replace('.png','.gif'),{thumb}],[original.replace('.png','.GIF')+'?sig=1',{thumb}],
  ['data:image/gif;base64,AAAA',{thumb}],[original.replace('.png','.webp'),{}],[original,{thumb:original}],
  [original+'?sig=1',{thumb}],['https://images.example/photo.png',{thumb}]
 ])assert.doesNotMatch(scope.chatImageMarkup({meta},image,'照片',sticker),/\bsrcset=/,image);
 scope.chatPreviewStatus.set(thumb,false);
 const fallback=scope.chatImageMarkup({meta:{thumb}},original,'照片');assert.doesNotMatch(fallback,/\bsrcset=/);assert.ok(fallback.includes('src="'+original+'"'));
});
test('a failed 640px candidate removes srcset before falling back to the original image',()=>{
 const attrs=new Map([['src',thumb],['srcset',thumb+' 1x,'+original+'?thumb=640 2x']]),listeners={};
 const img={isConnected:true,dataset:{mediaPreview:'thumbnail'},complete:false,closest:()=>({dataset:{bubble:'image-1'}}),getAttribute:name=>attrs.get(name),removeAttribute:name=>attrs.delete(name),addEventListener:(event,handler)=>listeners[event]=handler,set src(value){attrs.set('src',value);}};
 const scope=vm.createContext({deps:{state:{messages:[{id:'image-1',type:'image',content:original,meta:{thumb}}]}},safeImage:()=>true,rememberChatPreview(){}});
 vm.runInContext(mediaPart('  function bindChatThumbnails(','  function chooseComposerFiles('),scope);
 scope.bindChatThumbnails({querySelectorAll:()=>[img]});listeners.error();
 assert.equal(attrs.get('src'),original);assert.equal(attrs.has('srcset'),false);assert.equal(img.dataset.mediaPreview,'original');
});
