// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const mediaFunction=name=>appFunction(name,'media-upload');
const original='/api/media/original.png',thumb='/api/media/thumb.jpg';
function fixture(){const scope=vm.createContext({authEpoch:1,mediaThumbnails:false,chatImageSizes:new Map(),chatPreviewStatus:new Map(),thumbnailQueue:[],thumbnailWorkers:0,safeImage:value=>typeof value==='string'&&value.startsWith('/api/media/'),esc:value=>value});linkAppDependencies(scope);vm.runInContext(['queueChatThumbnail','drainChatThumbnails','fitChatImage','chatImageMarkup','scheduleChatPreviewWarmup'].map(mediaFunction).join('\n'),scope);return scope;}
test('chat preview uses the thumbnail without embedding the original and keeps sticker animation source',()=>{
 const f=fixture(),message={meta:{thumb}};
 const markup=f.chatImageMarkup(message,original,'聊天图片');
 assert.ok(markup.includes('src="'+thumb+'"'));assert.ok(!markup.includes(original));assert.ok(markup.includes('data-media-preview="thumbnail"'));
 assert.ok(f.chatImageMarkup(message,original,'聊天表情',true).includes('src="'+original+'"'));
 assert.ok(f.chatImageMarkup({meta:{}},original,'聊天图片').includes('src="'+original+'"'));
 assert.ok(f.chatImageMarkup({meta:{thumb:'javascript:alert(1)'}},original,'聊天图片').includes('src="'+original+'"'));
});
test('chat preview reserves a square before decode and reuses the measured aspect on return',()=>{
 const f=fixture();assert.ok(f.chatImageMarkup({meta:{thumb}},original,'聊天图片').includes('width="120" height="120"'));
 f.chatImageSizes.set(thumb,{width:150,height:90});assert.ok(f.chatImageMarkup({meta:{thumb}},original,'聊天图片').includes('width="150" height="90"'));
});
test('thumbnail work is limited to two and disconnected queued photos are skipped',async()=>{
 const f=fixture(),pending=[],started=[];f.backfillThumbnail=img=>{started.push(img.id);return new Promise(resolve=>pending.push(resolve));};
 const photos=Array.from({length:5},(_,id)=>({id,isConnected:true,dataset:{}}));for(const img of photos)f.queueChatThumbnail(img);
 assert.equal(started.length,2);photos[2].isConnected=false;pending.shift()();await new Promise(setImmediate);assert.deepEqual(started,[0,1,3]);
 f.queueChatThumbnail(photos[3]);assert.equal(f.thumbnailQueue.length,1);
 while(pending.length){pending.shift()();await new Promise(setImmediate);}assert.deepEqual(started,[0,1,3,4]);assert.equal(f.thumbnailWorkers,0);
});
test('personal profile avatar starts eagerly while list avatars keep the short key',()=>{
 const profile={name:'我',avatar:original},f=vm.createContext({mediaThumbnails:false,state:{profile},route:{name:'me'},avatarKey:()=> '1',esc:value=>value,assetIcon:()=>'',Math});
 linkAppDependencies(f);
 vm.runInContext(mediaFunction('imageThumbnail'),f);
 vm.runInContext(['avatarThumbSizes','avatarSrcset','avatar'].map(name=>appFunction(name,'app')).join('\n'),f);
 assert.ok(f.avatar(profile,64).includes('src="'+original+'"'));assert.ok(f.avatar(profile,64).includes('loading="eager"'));
 f.route.name='profile';assert.ok(f.avatar(profile,60).includes('src="'+original+'"'));
 f.route.name='contacts';const markup=f.avatar(profile,40);assert.ok(markup.includes('src="'+original+'"'));assert.ok(markup.includes('data-avatar-key="1"'));assert.ok(markup.includes('loading="lazy"'));
});
test('idle warmup is thumbnail-only, limited to two conversations and four URLs for the page',async()=>{
 const f=fixture(),scheduled=[],requested=[];Object.assign(f,{previewWarmups:new Map(),previewWarmupTimer:0,navigator:{connection:{effectiveType:'4g'}},route:{name:'chats'},document:{hidden:false},window:{},state:{messages:[]},setTimeout:fn=>{scheduled.push(fn);return scheduled.length;},Image:class{constructor(){this.naturalWidth=320;this.naturalHeight=200;}set src(value){requested.push(value);}decode(){return Promise.resolve();}}});
 for(let i=0;i<12;i++)f.state.messages.push({roleId:['a','b','c'][i%3],content:original,meta:{thumb:'/api/media/preview-'+i+'.jpg'}});
 f.scheduleChatPreviewWarmup(['a','b']);f.scheduleChatPreviewWarmup(['a','b']);assert.equal(scheduled.length,1);scheduled.shift()();await Promise.resolve();
 assert.equal(requested.length,4);assert.ok(requested.every(value=>value.includes('preview-')));assert.equal(f.previewWarmups.size,4);
 f.scheduleChatPreviewWarmup(['b','c']);assert.equal(scheduled.length,0);
});
function pendingWarmup(){
 const f=fixture(),timers=[],idle=[],decoders=[],requested=[];
 Object.assign(f,{previewWarmups:new Map(),previewWarmupTimer:0,navigator:{},route:{name:'chats'},document:{hidden:false},
  state:{messages:[{roleId:'a',meta:{thumb}}]},window:{requestIdleCallback:fn=>idle.push(fn)},
  setTimeout:fn=>{timers.push(fn);return 17;},Image:class{
   constructor(){this.naturalWidth=320;this.naturalHeight=200;}
   set src(url){requested.push(url);}
   decode(){return new Promise(resolve=>decoders.push(resolve));}
  }});
 f.scheduleChatPreviewWarmup(['a']);timers.shift()();
 return {f,timers,idle,requested,decoders};
}
test('queued preview warmup is safe after session cleanup and cannot clear a reused timer',()=>{
 const loggedOut=pendingWarmup();
 loggedOut.f.authEpoch++;loggedOut.f.state=null;loggedOut.f.previewWarmupTimer=0;
 assert.doesNotThrow(()=>loggedOut.idle.shift()());
 assert.deepEqual(loggedOut.requested,[]);
 const {f,timers,idle,requested}=pendingWarmup();
 f.authEpoch++;f.previewWarmupTimer=0;f.state={messages:[{roleId:'a',meta:{thumb}}]};
 f.scheduleChatPreviewWarmup(['a']);
 idle.shift()();
 assert.equal(f.previewWarmupTimer,17,'the new session owns the reused timer id');
 assert.deepEqual(requested,[]);
 timers.shift()();idle.shift()();
 assert.equal(f.previewWarmupTimer,0);
 assert.deepEqual(requested,[thumb]);
});
test('late preview decode cannot write dimensions into the next session',async()=>{
 const {f,idle,decoders}=pendingWarmup();
 idle.shift()();
 f.authEpoch++;f.previewWarmups.clear();f.chatImageSizes.clear();
 decoders.shift()();await Promise.resolve();
 assert.equal(f.chatImageSizes.size,0);
});
test('save-data and slow mobile connections do not schedule background images',()=>{
 for(const connection of [{saveData:true},{effectiveType:'3g'},{effectiveType:'2g'},{effectiveType:'slow-2g'}]){const f=fixture();Object.assign(f,{previewWarmups:new Map(),previewWarmupTimer:0,navigator:{connection},setTimeout:()=>{assert.fail('slow network scheduled a warmup');}});f.scheduleChatPreviewWarmup(['a']);}
});
test('quoted image prefers its existing thumbnail and still points to the quoted message',()=>{
 const f=vm.createContext({state:{profile:{name:'我'},messages:[{id:'photo',meta:{thumb}}]},safeImage:value=>typeof value==='string'&&value.startsWith('/api/media/'),esc:value=>value,richText:value=>value,roleName:()=> '朋友',renderExpiredImage:()=>''});
 f.messageById=id=>require('../public/state-sync.js').index(f.state).messagesById.get(id);
 linkAppDependencies(f);
 vm.runInContext(appFunction('renderMessageQuote','chat-actions'),f);
 const markup=f.renderMessageQuote({messageId:'photo',sender:'user',type:'image',content:original},{});assert.ok(markup.includes('src="'+thumb+'"'));assert.ok(!markup.includes(original));assert.ok(markup.includes('data-quote-message="photo"'));
});
