// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {appFunction}=require('./fixtures/app-source.cjs'),S=require('../lib/state.cjs');
const script=name=>fs.readFileSync(require.resolve('../public/'+name+'.js'),'utf8');
const image='/api/media/'+'a'.repeat(64)+'.png';

test('无含义表情送达后可从气泡下补标注，已标注的图不提示',()=>{
  const sticker={id:'mine',image,semantic:{status:'pending'}};
  const m={id:'msg',roleId:'r',type:'image',sender:'user',status:'sent',meta:{stickerId:sticker.id},content:image,createdAt:1};
  const state={profile:{},stickers:[sticker]},window={Pipi:{esc:String,getState:()=>state}};
  const c=vm.createContext({window,state,roleById:()=>({id:'r'}),route:{arg:'r'},messagesForRole:()=>[m],displayMessages:x=>x,
    forceBottomRole:null,chatHistoryWindows:new Map(),chatHistoryPageSize:20,focusMessageId:null,chatScrolls:new Map(),
    chatRowHTML:new Map(),chatSelection:null,transcriptViews:new Map(),transactionById(){},pendingSends:new Map(),failedSends:new Map(),
    retryingMessages:new Set(),esc:String,richText:String,shortTime:String,safeImage:()=>true,chatImageMarkup:()=>'<img>',avatar:()=>''});
  vm.runInContext(script('stickers')+'\n'+appFunction('renderChat','app'),c);
  const render=()=>c.renderChat(true).map(([,html])=>html).join('');
  const html=render();
  assert.match(html,/这张表情还没标注含义/);assert.match(html,/data-sticker-detail="mine"/);
  assert.doesNotMatch(html,/data-retry/);
  sticker.semantic.status='ready';assert.doesNotMatch(render(),/还没标注含义|data-sticker-detail/);
});

test('已入聊天记录的消息显示回复失败，重试针对回复',()=>{
  const deps={route:{arg:'r'},state:{messages:[{roleId:'r',id:'m',sender:'user',status:'error',error:'服务超时'}]}};
  let sheet;
  vm.runInNewContext(appFunction('retryableReply','chat-actions')+appFunction('confirmRetry','chat-actions')+"confirmRetry('m');",{deps,actionSheet:(caption,actions)=>{sheet={caption,actions};}});
  assert.match(sheet.caption,/消息已送达.*回复失败.*服务超时/);
  assert.equal(sheet.actions[0].label,'重试回复');
});

test('聊天加号添加表情后明确再点发送，整理页不提示发送',async()=>{
  for(const name of ['chat','stickers']){
    const route={name},state={stickers:[]},deps={route,state,authEpoch:1};
    let notice;
    const c=vm.createContext({deps,toast:text=>{notice=text;},uploadImage:async()=>image,act:async()=>state.stickers.push({id:'new',image}),updateComposer(){},refresh(){}});
    vm.runInContext(appFunction('uploadStickers','media-upload'),c);
    await c.uploadStickers([{name:'新图.png'}],route,1);
    assert.match(notice,/已添加/);assert.equal(notice.includes('再点表情即可发送'),name==='chat');
  }
});

test('好友表情库按共享含义计数，个人原图移除后仍然准确',()=>{
  const s=S.initial();S.apply(s,'role.save',{name:'好友'});
  const id=s.roles[0].id;
  S.apply(s,'sticker.add',{images:[image,image.replaceAll('aaaa','bbbb')]});
  S.apply(s,'role.stickers.add',{roleId:id,stickerIds:s.stickers.map(x=>x.id)});
  S.apply(s,'sticker.semantic.save',{id:s.stickers[0].id,meaning:'晚安',tags:[],usage:''});
  S.apply(s,'sticker.delete',{id:s.stickers[0].id});
  const state=()=>S.publicState(s),P=()=>({esc:String,uiIcon:()=>''}),window={Pipi:P()};
  const code=script('engine-ui');
  const c=vm.createContext({window,ui:{lifeStickerEditing:new Set()},state,P,esc:String,page:(_,body)=>body,note:String});
  vm.runInContext(script('stickers')+'\n'+code.slice(code.indexOf('  function renderStickers('),code.indexOf('  function renderReminders(')),c);
  for(const inline of [false,true]){
    const html=c.renderStickers(id,inline);
    assert.match(html,/可用 1 \/ 共 2/);assert.match(html,/未标注含义.*不可用/);
  }
});
