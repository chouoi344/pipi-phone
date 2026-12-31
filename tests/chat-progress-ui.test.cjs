// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const code=app.slice(app.indexOf('  function chatProgressLabel('),app.indexOf('  async function syncChatProgress('));
function fixture(){
  let typing=false,at=100000,timer=0;
  const timers=new Map(),title={textContent:''},text={textContent:''},cancel={hidden:true},elapsed={textContent:''};
  const status={hidden:true,querySelector:selector=>({'[data-chat-progress-text]':text,'[data-chat-cancel]':cancel,'[data-chat-elapsed]':elapsed})[selector]};
  const view={querySelector:selector=>selector==='[data-chat-title]'?title:selector==='.chat-retry-status'?status:{classList:{toggle(){}}}};
  const scope=vm.createContext({patchChats(){},sessionWritable:()=>true,Date:{now:()=>at},view,document:{hidden:false},window:{PipiEngine:{isTyping:()=>typing}},roleById:()=>({name:'保留好友名字'}),roleName:role=>role.name,setInterval:fn=>{const id=++timer;timers.set(id,fn);return id;},clearInterval:id=>timers.delete(id)});
  vm.runInContext(`let route={name:'chat',arg:'alice'},slowReplyRole='',chatProgressSequence=0,activeChatProgress=null,chatProgressTimer=0;${code}globalThis.ui={updateTyping,label:chatProgressLabel,leave:()=>route={name:'chats'},role:id=>route={name:'chat',arg:id}};`,scope);
  return {scope,ui:scope.ui,title,text,cancel,elapsed,status,timers,setTyping:value=>{typing=value;},tick:()=>{at+=1000;for(const fn of [...timers.values()])fn();}};
}
test('真实顶部函数显示业务阶段和真实耗时，模型/工具等待保留好友名字且没有假百分比',()=>{
  const f=fixture();f.ui.updateTyping('alice',false,{phase:'model',startedAt:90000});assert.equal(f.title.textContent,'保留好友名字');assert.equal(f.text.textContent,'正在生成回复 · 10秒');assert.equal(f.cancel.hidden,true);assert.equal(f.status.hidden,false);
  f.tick();assert.equal(f.text.textContent,'正在生成回复 · 11秒');
  f.ui.updateTyping('alice',false,{phase:'tool',startedAt:90000,toolName:'send_transfer',args:{private:'不进文案'}});assert.match(f.text.textContent,/正在处理操作/);assert.doesNotMatch(f.text.textContent,/send_transfer|private|%/);
});
test('媒体语音阶段不冒充输入中，投递保留原typing，失败/取消后状态和本地计时都清空',()=>{
  const f=fixture();f.ui.updateTyping('alice',false,{phase:'media',operation:'voice',startedAt:80000});assert.equal(f.text.textContent,'正在生成语音 · 20秒');assert.equal(f.title.textContent,'保留好友名字');
  f.setTyping(true);f.ui.updateTyping('alice',false,{phase:'delivering',startedAt:80000});assert.equal(f.title.textContent,'对方正在输入…');
  f.setTyping(false);f.ui.updateTyping('alice',false,{phase:null});assert.equal(f.title.textContent,'保留好友名字');assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
});
test('首轮、重试和备用模型共用停止行与真实计时，完整阶段只保留在提示中',()=>{
  const f=fixture();
  for(const [operation,label] of [[undefined,'正在生成回复'],['retry','正在重试'],['fallback','备用模型回复中']]){
    f.ui.updateTyping('alice',true,{phase:'model',slow:true,canCancel:true,startedAt:90000,operation});
    assert.equal(f.text.hidden,true);assert.equal(f.cancel.hidden,false);
    assert.equal(f.cancel.title,label+' · 10秒');assert.equal(f.elapsed.textContent,' · 10秒');
  }
});
test('停止行跨分钟继续计时，进入不可取消阶段恢复进度，清空后不残留',()=>{
  const f=fixture();
  f.ui.updateTyping('alice',false,{phase:'model',startedAt:41000,canCancel:true});
  assert.equal(f.elapsed.textContent,' · 59秒');f.tick();assert.equal(f.elapsed.textContent,' · 1分0秒');
  f.ui.updateTyping('alice',false,{phase:'media',operation:'image',startedAt:41000,canCancel:false});
  assert.equal(f.cancel.hidden,true);assert.equal(f.text.hidden,false);
  assert.equal(f.text.textContent,'正在生成图片 · 1分0秒');assert.equal(f.elapsed.textContent,'');
  f.ui.updateTyping('alice',true,{slow:true});
  assert.equal(f.cancel.hidden,false);assert.equal(f.elapsed.textContent,'');assert.equal(f.text.hidden,true);
  f.ui.updateTyping('alice',false,null);assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
});
test('旧slow重试文案与取消权限保留，无slow的业务进度不添加取消按钮',()=>{
  const f=fixture();f.ui.updateTyping('alice',true,{phase:'model',startedAt:90000});assert.equal(f.text.textContent,'对方回复较慢，正在重试…');assert.equal(f.cancel.hidden,false);
  f.ui.updateTyping('alice',false,{phase:'model',startedAt:90000});assert.equal(f.cancel.hidden,true);
  f.ui.updateTyping('alice',true,{typing:false,slow:true});assert.equal(f.text.textContent,'对方回复较慢，正在重试…');assert.equal(f.cancel.hidden,false);
});
test('排队耗时来自enqueuedAt；离开聊天停止本地计时，不新发网络请求',()=>{
  const f=fixture();f.ui.updateTyping('alice',false,{phase:'queued',enqueuedAt:95000,startedAt:null});assert.equal(f.text.textContent,'正在等待回复 · 5秒');
  f.ui.leave();f.tick();assert.equal(f.timers.size,0);
});
test('离开会话后收到该角色完成事件，返回时不复活旧阶段或计时',()=>{
  const f=fixture();f.ui.updateTyping('alice',false,{roleId:'alice',phase:'model',startedAt:90000});f.ui.leave();
  f.ui.updateTyping('alice',false,{roleId:'alice',phase:null});f.ui.role('alice');f.ui.updateTyping('alice');
  assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
});
test('其他角色的结束事件不清掉当前会话进度',()=>{
  const f=fixture();f.ui.updateTyping('alice',false,{roleId:'alice',phase:'model',startedAt:90000});f.ui.updateTyping('bob',false,{roleId:'bob',phase:null});
  assert.equal(f.status.hidden,false);assert.equal(f.text.textContent,'正在生成回复 · 10秒');assert.equal(f.timers.size,1);
});
test('真实SSE error/stop清除未知阶段，open查询后才恢复服务器阶段',()=>{
  const f=fixture(),streams=[];
  class Events{constructor(){this.listeners=new Map();streams.push(this);}addEventListener(name,callback){this.listeners.set(name,callback);}emit(name,status){this.listeners.get(name)?.({data:JSON.stringify(status)});}close(){this.closed=true;}}
  f.scope.EventSource=Events;f.scope.window.EventSource=Events;
  const engine=fs.readFileSync(path.join(__dirname,'../public/engine-ui.js'),'utf8'),start=engine.indexOf('  let probeEnabled='),end=engine.indexOf('  function activity(',start),shared=engine.slice(engine.indexOf('  let feedWanted='),engine.indexOf('  function sync('));
  f.scope.setTimeout=setTimeout;f.scope.clearTimeout=clearTimeout;
  vm.runInContext(`const ui={typing:new Set(),started:false,memCache:new Map(),memLoading:new Map(),memExpanded:new Set(),memRecallResults:new Map(),lifeMemoryViews:new Map(),lifeStickerEditing:new Set(),importWrites:new Map(),activity:new Map()};let progressQueries=0;const scheduleDraftKey='',voiceDraftKey='',outreachDraftKey='';const P=()=>({getState:()=>({}),updateTyping:globalThis.ui.updateTyping,syncChatProgress(){progressQueries++;setChatProgress({roleId:'alice',typing:false,slow:false,phase:'tool',startedAt:95000});}});function task(work){work();}async function load(){return {timezone:'UTC'};}function sync(){}function watchPending(){}function stopPendingWatch(){}function removeSessionKey(){}window.PipiEngine={isTyping:id=>ui.typing.has(id)};${shared}${engine.slice(start,end)}globalThis.engine={start,stop,pause,setChatProgress,queries:()=>progressQueries};`,f.scope);
  f.scope.engine.start();const stream=streams[0];stream.emit('typing',{roleId:'alice',typing:false,slow:false,phase:'model',startedAt:90000});assert.equal(f.status.hidden,false);assert.equal(f.timers.size,1);
  stream.emit('error');assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
  stream.emit('open');assert.equal(f.scope.engine.queries(),1);assert.equal(f.text.textContent,'正在处理操作 · 5秒');assert.equal(f.status.hidden,false);
  f.scope.engine.pause();assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);assert.equal(stream.closed,true);
  stream.emit('typing',{roleId:'alice',typing:true,phase:'model',startedAt:90000});assert.equal(f.status.hidden,true);
  f.scope.engine.start();streams[1].emit('open');assert.equal(f.scope.engine.queries(),2);assert.equal(f.status.hidden,false);
  f.scope.engine.stop();assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);assert.equal(streams[1].closed,true);
});
test('断线前已发出的GET进度晚到不复活旧阶段，重连新查询能恢复',async()=>{
  const f=fixture();let release;
  f.scope.api=()=>new Promise(resolve=>{release=resolve;});f.scope.window.PipiEngine.setChatProgress=progress=>f.ui.updateTyping(progress.roleId,progress.slow,progress);
  const start=app.indexOf('  async function syncChatProgress('),end=app.indexOf('  async function cancelChatReply(',start);
  vm.runInContext(app.slice(start,end)+'globalThis.pollProgress=syncChatProgress;',f.scope);
  f.ui.updateTyping('alice',false,{phase:'model',startedAt:90000});const pending=f.scope.pollProgress();f.ui.updateTyping(undefined,false,null);
  release({phase:'model',startedAt:90000,typing:false,slow:false});await pending;assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
  f.scope.api=async()=>({phase:'media',operation:'image',startedAt:99000,typing:false,slow:false});await f.scope.pollProgress();assert.equal(f.text.textContent,'正在生成图片 · 1秒');assert.equal(f.status.hidden,false);
});
test('离线本机副本不查询或编造实时进度，确认联网后才读取',async()=>{
  const f=fixture();let queries=0;f.scope.sessionWritable=()=>false;f.scope.api=async()=>{queries++;return {phase:'model',startedAt:99000};};f.scope.window.PipiEngine.setChatProgress=progress=>f.ui.updateTyping(progress.roleId,progress.slow,progress);
  const start=app.indexOf('  async function syncChatProgress('),end=app.indexOf('  async function cancelChatReply(',start);vm.runInContext(app.slice(start,end)+'globalThis.pollProgress=syncChatProgress;',f.scope);
  await f.scope.pollProgress();assert.equal(queries,0);assert.equal(f.status.hidden,true);f.scope.sessionWritable=()=>true;await f.scope.pollProgress();assert.equal(queries,1);assert.equal(f.status.hidden,false);
});
test('流式思考复用现有状态栏，正文首字到达后显示输入提示，结束恢复好友名字',()=>{
  const f=fixture();
  f.ui.updateTyping('alice',false,{phase:'reasoning',startedAt:99000});assert.equal(f.text.textContent,'正在整理回复 · 1秒');assert.equal(f.status.hidden,false);
  f.setTyping(true);f.ui.updateTyping('alice',false,{phase:'writing',startedAt:99000});
  assert.equal(f.title.textContent,'对方正在输入…');assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
  f.setTyping(false);f.ui.updateTyping('alice',false,{phase:null});assert.equal(f.title.textContent,'保留好友名字');
});


test('all chat skins show an image count from one to three seconds without a cancel button, then clear it',()=>{
 for(const skin of ['classic','waterdrop','moon']){
  const f=fixture();let painted=0;f.scope.view.dataset={skin};f.scope.window.WaterdropChat={updateTyping(){painted++;}};
  f.ui.updateTyping('alice',false,{phase:'media',operation:'image',startedAt:99000,typing:false});
  assert.equal(f.text.textContent,'正在生成图片 · 1秒');assert.equal(f.status.hidden,false);assert.equal(f.cancel.hidden,true);assert.equal(f.title.textContent,'保留好友名字');
  f.tick();assert.equal(f.text.textContent,'正在生成图片 · 2秒');f.tick();assert.equal(f.text.textContent,'正在生成图片 · 3秒');assert.ok(painted>=3,skin);
  f.ui.updateTyping('alice',false,{phase:null,typing:false});assert.equal(f.status.hidden,true);assert.equal(f.timers.size,0);
 }
});
