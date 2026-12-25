// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {appSource,appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
const app=read('app.js'),features=read('features.js');
const section=(source,start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function context(code,values={}){code=appFunction('needsChatModel','app')+code;const scope=vm.createContext({connection:{response(){},failure(){}},authEpoch:1,sessionConfirmed:true,sessionWritable:()=>true,state:null,composerSelection:{start:0,end:0},composerScroll:{input:0,emoji:0},window:{},console,Map,Set,JSON,Number,Math,Date,crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,...values});require('./fixtures/picker-runtime.cjs').install(scope);linkAppDependencies(scope);if(values.forChat)require('./fixtures/app-source.cjs').installChatFixture(scope);vm.runInContext(code,scope);return scope;}
const image='data:image/png;base64,aGVsbG8=';

test('F1: repeated photo avatars share one short key and the source map stays bounded',()=>{
 const f=context(appFunction('imageThumbnail','media-upload')+section(app,'  function avatarKey','  new MutationObserver')+section(app,'  function avatar(entity','  function toast'),{state:null,mediaThumbnails:false,avatarKeys:new Map(),avatarSources:new Map(),avatarSequence:0,safeImage:s=>s?.startsWith('data:image/'),esc:escape,assetIcon:()=>'<i></i>'});
 const one=f.avatar({name:'照片好友',avatar:image});assert.match(one,/data-avatar-key="1"/);assert.ok(!one.includes(image));assert.equal(f.avatarKey(image),'1');
 for(let i=0;i<600;i++)f.avatarKey(image+i);assert.equal(f.avatarKeys.size,512);assert.equal(f.avatarSources.size,512);assert.ok(!f.avatarKeys.has(image));
 const key=f.avatarKey(image),node={nodeType:1,dataset:{avatarKey:key},matches:()=>true,hasAttribute:()=>false};f.paintAvatars(node);assert.equal(node.src,image);
});

test('F2: queued chat redraw preserves a nonempty draft, selection and focus; IME defers it',()=>{
 let draws=0,restores=0;const input={text:'未发出的草稿',scrollTop:17,isContentEditable:true,focus(){document.activeElement=this;}};
 const document={activeElement:input},view={querySelector:()=>input};
 const f=context(section(app,'  function flushRender','  function updateTyping'),{pendingRender:true,state:{},modalOpen:false,composeComposing:true,searchComposing:false,recordingSession:null,route:{name:'chat',arg:'a'},document,view,roleRoutes:new Set(['chat']),roleById:()=>({id:'a'}),captureChatLayout:()=>({top:20}),readComposerText:e=>e.text,readComposerSelection:()=>({start:2,end:5}),composerScroll:{},refresh:()=>{draws++;f.pendingRender=false;},restoreChatLayout:()=>restores++,syncVisibleChatRead(){},setComposerSelection:(node,start,end)=>{node.selection=[start,end];}});
 f.flushRender(true);assert.equal(draws,0);assert.equal(f.pendingRender,true);f.composeComposing=false;f.flushRender(true);assert.equal(draws,1);assert.equal(restores,1);assert.equal(f.composeText,'未发出的草稿');assert.equal(f.composerScroll.input,17);assert.deepEqual(input.selection,[2,5]);assert.equal(document.activeElement,input);
});

test('F4: JSON and binary network failures both show a Chinese error',async()=>{
 const code=appFunction('api','app')+appFunction('apiRaw','app');
 const f=context(code,{authEpoch:1,csrf:'',window:{PipiNetwork:{request:async()=>{throw new TypeError('Failed to fetch');}}}});
 await assert.rejects(f.api('/api/test'),/网络连接失败，请检查网络后重试/);await assert.rejects(f.apiRaw('/api/test','bytes'),/网络连接失败，请检查网络后重试/);
});

test('F5: memory drafts survive a disconnected view and old session drafts migrate once',()=>{
 const saved=new Map([['pipi.chat-drafts',JSON.stringify({a:{text:'旧草稿',quote:'q1'},b:{text:'另一个好友',quote:'quote'},gone:{text:'已删除好友'}})]]),storage={getItem:k=>saved.get(k)??null,removeItem:k=>saved.delete(k)};
 const f=context(section(app,'  function persistChatDrafts','  async function restoreBrowserPage'),{state:{},drafts:new Map(),route:{name:'chat',arg:'a'},composeText:'',quoteId:'',chatDraftKey:'pipi.chat-drafts',sessionStorage:storage,roleById:id=>['a','b'].includes(id)});
 f.restoreChatDrafts();assert.equal(f.composeText,'旧草稿');assert.equal(f.quoteId,'q1');assert.equal(f.drafts.has('gone'),false);f.composeText='当前草稿';f.persistChatDrafts();f.state=null;f.persistChatDrafts();assert.equal(f.drafts.get('a').text,'当前草稿');assert.equal(JSON.parse(saved.get('pipi.chat-drafts')).a.text,'旧草稿','input never synchronously serializes storage');
 f.state={};f.composeText='';f.quoteId='';f.restoreChatDrafts();assert.equal(f.composeText,'当前草稿');assert.equal(f.drafts.get('b').text,'另一个好友');
});

const afterStorage=()=>new Promise(resolve=>setImmediate(resolve));
function sendFixture(api){const ready=section(app,'  function canSendComposerDraft(','  function syncComposerControls(');const f=context(ready+section(app,'  function showPendingSend(','  async function retryMessage('),{forChat:true,sending:false,imageVariants:false,composeImageMeta:null,composeComposing:false,recordingSession:null,composeText:'失败文字',composeImage:'',composeStickerId:'',quoteId:'',composerSelection:{start:0,end:0},panel:'',route:{name:'chat',arg:'a'},roleById:()=>({id:'a'}),quotedMessage:()=>null,pendingSends:new Map(),pendingStickers:new Set(),failedSends:new Map(),drafts:new Map(),composerHistories:new Map(),chatScrolls:new Map(),window:{PipiEngine:{resetActivity(){}}},updateComposer(){},api,receiveState(){},toastEl:{},toast(){},refresh(){},persistChatDrafts(){},rememberComposerEdit(){},syncComposerDraft(){},view:{querySelector:()=>null},document:{activeElement:null},uploadImageData:async image=>image});f.rows=require('./fixtures/app-source.cjs').installOutboxFixture(f);return f;}

test('missing send dependencies and failed request ID creation never clear the draft or undo history',async()=>{
 for(const condition of ['metadata','submit','session','schedule','id']){
  let calls=0;
  const f=sendFixture(()=>calls++);
  f.drafts.set('a',{text:f.composeText});f.composerHistories.set('a',{undo:['保留']});
  if(condition==='metadata'){
   f.window.PipiStateSync={needsMetadata:()=>true};
   f.state.settings.ai={assign:{},cachedChatReady:true};
  }
  if(condition==='submit')f.submitOutgoing=undefined;
  if(condition==='session')f.sessionWritable=undefined;
  if(condition==='schedule')f.window.PipiPageState={};
  if(condition==='id')f.crypto={randomUUID(){throw new Error('模拟失败');}};
  await f.sendMessage();
  assert.equal(calls,0,condition);assert.equal(f.pendingSends.size,0);
  assert.equal(f.composeText,'失败文字');assert.equal(f.drafts.get('a').text,f.composeText);
  assert.deepEqual(f.composerHistories.get('a').undo,['保留']);
 }
});
test('F6: a lost response stays separate from newer input and retry reuses its request ID',async()=>{
 const calls=[];let reject;const f=sendFixture((route,body)=>{calls.push(body);return calls.length===1?new Promise((_,r)=>reject=r):Promise.resolve({state:{}});});
 const first=f.sendMessage();f.composeText='新输入';f.composerSelection={start:2,end:2};await afterStorage();reject(new Error('断网'));await first;assert.equal(f.composeText,'新输入');assert.equal(f.composerSelection.start,2);
 let menu;f.actionSheet=(_,actions)=>menu=actions;f.openFailedSend(calls[0].requestId);await menu[0].run();assert.equal(f.composeText,'新输入');assert.equal(calls[0].requestId,calls[1].requestId);assert.equal(f.failedSends.size,0);
});

test('F6: failure while another chat is active keeps both drafts and a pending retry',async()=>{
 let reject;const f=sendFixture(()=>new Promise((_,r)=>reject=r));const pending=f.sendMessage();await afterStorage();f.route={name:'chat',arg:'b'};f.composeText='小乙草稿';f.drafts.set('a',{text:'小甲新草稿'});reject(new Error('断网'));await pending;assert.equal(f.composeText,'小乙草稿');assert.equal(f.drafts.get('a').text,'小甲新草稿');const [item]=f.failedSends.values();assert.equal(item.roleId,'a');assert.equal(item.text,'失败文字');
});

test('F03: two lost responses keep independent retries during IME input; editing one changes only its ID',async()=>{
 const calls=[],rejects=[];
 const f=sendFixture((_,body)=>{calls.push(body);return calls.length<3?new Promise((resolve,reject)=>rejects.push(reject)):Promise.resolve({state:{}});});
 f.quotedMessage=id=>id?{id}:null;f.quoteId='old-quote';const first=f.sendMessage();
 f.composeText='第二条';const second=f.sendMessage();
 f.composeComposing=true;f.composeText='第三条正在选字';f.composerSelection={start:3,end:3};
 // The second message is already durable, but may not overtake the first
 // one. Simulate both lost responses in actual dispatch order.
 await afterStorage();assert.equal(calls.length,1);assert.equal(f.rows.size,2);
 rejects[0](new Error('未收到回执'));await first;
 for(let i=0;i<50&&calls.length<2;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(calls.length,2);rejects[1](new Error('未收到回执'));
 await afterStorage();
 await Promise.all([first,second]);assert.equal(f.failedSends.size,2);assert.equal(f.composeText,'第三条正在选字');assert.equal(f.composerSelection.end,3);assert.equal(f.composeComposing,true);
 let menu,submit;
 const editor={dataset:{}};let dismisses=0,closed;
 f.overlay={querySelector:()=>editor};f.toastEl.onclick=()=>dismisses++;
 f.actionSheet=(_,actions)=>menu=actions;f.openModal=(_,body,fn)=>submit=fn;f.closeModal=notify=>{closed=notify;};f.esc=escape;
 f.FormData=class{get(){return '改过的第一条';}has(){return false;}};
 f.openFailedSend(calls[0].requestId);menu[1].run();
 assert.equal(dismisses,1);assert.match(editor.dataset.confirmDiscard,/修改/);
 f.navigator={onLine:false};assert.throws(()=>submit({}),/联网/);assert.equal(closed,undefined);assert.equal(calls.length,2);assert.equal(f.failedSends.size,2);
 const guard=f.needsChatModel;f.needsChatModel=undefined;f.navigator.onLine=true;
 assert.throws(()=>submit({}),/聊天模型/);assert.equal(closed,undefined);assert.equal(calls.length,2);assert.equal(f.failedSends.size,2);
 f.needsChatModel=guard;
 f.navigator.onLine=true;await submit({});assert.equal(closed,false);
 assert.throws(()=>submit({}),/状态已变化/);assert.equal(calls.length,3);
 assert.notEqual(calls[0].requestId,calls[2].requestId);assert.equal(calls[2].text,'改过的第一条');assert.equal(calls[2].quoteId,'old-quote');
 assert.equal(f.failedSends.size,1);assert.equal(f.failedSends.get(calls[1].requestId).text,'第二条');
 f.confirmDialog=(_,body,fn)=>fn();f.openFailedSend(calls[1].requestId);menu[2].run();await afterStorage();
 assert.equal(calls.length,3);assert.equal(f.failedSends.size,0);assert.equal(f.composeText,'第三条正在选字');
});

test('a failed sticker has its own retry target and leaves an unrelated draft and quote alone',async()=>{
 const calls=[];
 const f=sendFixture(async(_,body)=>{calls.push(body);if(calls.length===1)throw new Error('断网');return {state:{}};});
 f.composeText='保留这条';f.composeImage=image;f.quoteId='separate-quote';
 let menu;f.actionSheet=(_,actions)=>menu=actions;
 await f.sendSticker({id:'s1',image});
 assert.equal(f.failedSends.size,1);assert.equal(f.pendingStickers.size,0);
 const [item]=f.failedSends.values();assert.equal(item.stickerId,'s1');
 f.openFailedSend(item.requestId);await menu[0].run();
 assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);assert.equal(calls[1].quoteId,undefined);
 assert.equal(f.failedSends.size,0);assert.equal(f.composeText,'保留这条');assert.equal(f.composeImage,image);assert.equal(f.quoteId,'separate-quote');
});

test('F7: tapping a sticker sends no draft text and preserves the draft image and quote',async()=>{
 let body;const f=sendFixture(async(_,next)=>{body=next;return {state:{}};});f.composeText='还没发送';f.composeImage=image;f.quoteId='draft-quote';await f.sendSticker({id:'s1',image});assert.equal(body.text,'');assert.equal(body.stickerId,'s1');assert.equal(f.composeText,'还没发送');assert.equal(f.composeImage,image);assert.equal(f.quoteId,'draft-quote');
});

test('pending visible changes can be rolled back without discarding another confirmed update',async()=>{
 const server={roles:[{id:'a',pinned:false,muted:false,unread:2}],messages:[{id:'m',sender:'user',type:'text',content:'旧消息'}],favorites:[]};
 const pending=[],renders=[];
 const f=context(section(app,'  function displayRole(','  async function act(')+section(app,'  async function act(','\n  function '),{
   state:server,optimisticEdits:new Map(),sessionWritable:()=>true,api:()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),
   refresh(){renders.push(f.displayState());},setState(value){f.state=value;}
 });
 const pin=f.act('conversation.pin',{roleId:'a',pinned:true});
 const remove=f.act('message.delete',{id:'m'});
 assert.equal(f.displayState().roles[0].pinned,true);assert.equal(f.displayState().messages.length,0);
 pending[0].resolve({state:{...server,roles:[{...server.roles[0],pinned:true}]}});await pin;
 pending[1].reject(Error('连接中断'));await assert.rejects(remove,/连接中断/);
 assert.equal(f.displayState().roles[0].pinned,true);assert.equal(f.displayState().messages[0].id,'m');assert.ok(renders.length>=3);
});

test('F8: deleted, recalled and other-conversation quotes are rejected',()=>{
 const f=context(section(app,'  function quotedMessage','  function renderComposer'),{route:{arg:'a'},state:{messages:[{id:'ok',roleId:'a'},{id:'recalled',roleId:'a',meta:{kind:'recalled'}},{id:'other',roleId:'b'}]}});
 assert.equal(f.quotedMessage('ok').id,'ok');for(const id of ['gone','recalled','other'])assert.equal(f.quotedMessage(id),null);
});

test('F13: duplicate pictures consume no additional sticker slots',async()=>{
 let sent=0,message='';const state={stickers:Array.from({length:199},(_,i)=>({id:'s'+i,image:'img'+i}))};const files=[{name:'old.png',data:'img1'},{name:'new.png',data:'new'}];
 const route={name:'other'},epoch=1;
 const f=context(appFunction('uploadStickers','media-upload'),{state,route,authEpoch:epoch,stickerUploadEpoch:-1,uploadImage:async file=>file.data,act:async(_,payload)=>{sent++;assert.equal(payload.images.length,2);state.stickers.push({id:'new',image:'new'});},toast:text=>message=text,refresh(){},updateComposer(){}});
 await f.uploadStickers(files,route,epoch);assert.equal(sent,1);assert.match(message,/已添加 1 个表情，1 个重复/);await f.uploadStickers([{name:'new2.png',data:'new2'}],route,epoch);assert.equal(sent,1);assert.match(message,/还能添加 0 张/);
});

function featureFixture(initial={}){let current={roles:[{id:'a',name:'小甲'}],profile:{name:'我'},ledger:[],favorites:[],wallet:{balanceCents:100,transactions:[]},...initial};const listeners=new Set(),observers=new Set();
 const document={querySelector:()=>null,querySelectorAll:()=>[],getElementById:()=>({})};const P={getState:()=>current,onStateChange(fn){listeners.add(fn);return()=>listeners.delete(fn);},esc:escape,icons:{},avatar:()=>'',api(){throw new Error('wallet watcher must not request the server');}};
 const exposed='window.__features={ui,syncMomentRole,renderLedger,walletBillRows,watchDetail,favoriteBody};';const code=features.slice(0,features.lastIndexOf('})();'))+exposed+features.slice(features.lastIndexOf('})();'));
 const scope=context(code,{window:{Pipi:P},document,MutationObserver:class{constructor(fn){this.fn=fn;}observe(){observers.add(this);}disconnect(){observers.delete(this);}},setInterval(){throw new Error('wallet watcher must not poll');},clearInterval(){}});return {f:scope.window.__features,set:next=>{current=next;for(const listener of [...listeners])listener(next);},get:()=>current,tick:()=>{for(const observer of [...observers])observer.fn();},subscriptions:()=>listeners.size,observers:()=>observers.size};}

test('F16: deleting the selected moment friend restores the default viewpoint',()=>{const {f}=featureFixture();f.ui.momentRole='deleted';f.syncMomentRole();assert.equal(f.ui.momentRole,'all');});
test('F19: an obsolete custom ledger category resets to all',()=>{const {f}=featureFixture();f.ui.category='不再存在';const html=f.renderLedger();assert.equal(f.ui.category,'all');assert.match(html,/全部分类/);});
test('F20: wallet overlays subscribe to changed local data without timers or network, and detach immediately on removal',()=>{const x=featureFixture();let painted=0;const root={isConnected:true,closest:()=>false};x.f.watchDetail(root,()=>x.get().wallet.balanceCents,()=>painted++);assert.equal(x.subscriptions(),1);x.tick();assert.equal(painted,0);x.set({...x.get(),wallet:{balanceCents:200}});assert.equal(painted,1,'a state event repaints immediately');x.tick();assert.equal(painted,1);root.isConnected=false;x.tick();assert.equal(x.subscriptions(),0);assert.equal(x.observers(),0);x.set({...x.get(),wallet:{balanceCents:300}});assert.equal(painted,1);});
test('F21: pending and returned incoming payments have labels and no income color',()=>{const {f}=featureFixture({wallet:{transactions:[{id:'pending',direction:'in',status:'pending',createdAt:1,amountCents:100},{id:'returned',direction:'in',status:'returned',createdAt:2,amountCents:200},{id:'received',direction:'in',status:'received',createdAt:3,amountCents:300}]}});const html=f.walletBillRows();assert.match(html,/待领取/);assert.match(html,/已退还/);assert.deepEqual([...html.matchAll(/data-payment-status="(\w+)"[^>]*>.*?<strong class="wallet-bill-amount ([\w-]+)"/g)].map(([,status,style])=>[status,style]).sort(),[['pending','is-unsettled'],['received','income'],['returned','is-unsettled']]);});
test('F22: a saved text-plus-photo message displays both content and its attachment',()=>{const {f}=featureFixture();const html=f.favoriteBody({type:'text',content:'照片说明',meta:{image}});assert.match(html,/照片说明/);assert.match(html,/favorite-image-button/);assert.ok(html.includes(image));});
test('F23: a reminder editor uses the configured interval for both default and minimum',()=>{
 const source=read('reminder-ui.js');let html;const sentinel=new Error('captured');const scope=context(section(source,'  function openEditor','  function bind(roleId)'),{P:()=>({getState:()=>({settings:{modules:{scheduler:{minIntervalHours:6}}}}),openModal:(_,body)=>{html=body;throw sentinel;}}),localParts:()=>({year:'2026',month:'11',day:'20',hour:'12',minute:'00'}),esc:escape,scheduleTypes:{once:'仅一次',interval:'固定间隔'},weekdays:['周日'],timezone:()=> 'Asia/Shanghai'});
 assert.throws(()=>scope.openEditor('a'),e=>e===sentinel);assert.match(html,/name="hours"[^>]+value="6"[^>]+min="6"/);
});

test('F20: a payment under an active child dialog waits until that dialog closes',()=>{const x=featureFixture();let blocked=true,painted=0;const root={isConnected:true,closest:()=>blocked};x.f.watchDetail(root,()=>x.get().wallet.balanceCents,()=>painted++);x.set({...x.get(),wallet:{balanceCents:200}});x.tick();assert.equal(painted,0);blocked=false;x.tick();assert.equal(painted,1);});

test('F23: a new installation without saved scheduler overrides keeps the one-hour default',()=>{
 const source=read('reminder-ui.js');let html;const sentinel=new Error('captured');const scope=context(section(source,'  function openEditor','  function bind(roleId)'),{P:()=>({getState:()=>({settings:{modules:{}}}),openModal:(_,body)=>{html=body;throw sentinel;}}),localParts:()=>({year:'2026',month:'11',day:'20',hour:'12',minute:'00'}),esc:escape,scheduleTypes:{once:'仅一次'},weekdays:['周日'],timezone:()=> 'Asia/Shanghai'});assert.throws(()=>scope.openEditor('a'),e=>e===sentinel);assert.match(html,/name="hours"[^>]+value="1"[^>]+min="1"/);
});

test('double submit while the first delivery is pending keeps just one request and the typed draft',async()=>{
 const calls=[];let finish;const f=sendFixture((path,body)=>{calls.push(body);return new Promise(resolve=>finish=resolve);});
 const first=f.sendMessage();await afterStorage();for(let n=0;n<5;n++){f.composeText='失败文字';await f.sendMessage();}assert.equal(calls.length,1);assert.equal(f.composeText,'失败文字');assert.equal(f.pendingSends.size,1);
 finish({state:{}});await first;assert.equal(f.pendingSends.size,0);
});
test('a rejected chat response carrying state keeps a retry entry and reuses its send ID',async()=>{
 const calls=[];const f=sendFixture(async(path,body)=>{calls.push(body);if(calls.length===1)throw Object.assign(new Error('未送达'),{state:{}});return {state:{}};});
 await f.sendMessage();assert.equal(f.composeText,'');assert.equal(f.failedSends.get(calls[0].requestId).text,'失败文字');
 let menu;f.actionSheet=(_,actions)=>menu=actions;f.openFailedSend(calls[0].requestId);await menu[0].run();assert.equal(calls[0].requestId,calls[1].requestId);
});
test('a send failure from the previous login never restores its draft into the new session',async()=>{
 let reject;const f=sendFixture(()=>new Promise((resolve,fail)=>reject=fail)),pending=f.sendMessage();await afterStorage();f.authEpoch++;f.composeText='新账号的文字';reject(new Error('旧会话已失效'));await pending;assert.equal(f.composeText,'新账号的文字');assert.equal(f.failedSends.size,0);assert.equal(f.drafts.size,0);
});

test('retry only locks the failed message and leaves the composer and other retries available',async()=>{
 const pending=[],calls=[],buttons=new Map(['first','second'].map(id=>[id,{setAttribute(){},classList:{contains:name=>id==='second'&&name==='reply-stopped'}}]));
 const f=context(appFunction('retryMessage','app'),{
   forChat:true,CSS:{escape:id=>id},retryingMessages:new Set(),
   view:{querySelector:selector=>buttons.get(selector.split('"')[1])},api:async(_,body)=>{calls.push(body.messageId);return new Promise(r=>pending.push(()=>r({state:{}})));},receiveState(){}
 });
 f.state.messages=[{id:'first',type:'text'},{id:'second',type:'text'}];
 const first=f.retryMessage('first'),second=f.retryMessage('second');await f.retryMessage('first');
 assert.deepEqual(calls,['first','second']);assert.equal(buttons.get('first').disabled,true);assert.equal(buttons.get('second').disabled,true);
 pending[0]();await first;assert.equal(buttons.get('first').disabled,false);assert.equal(buttons.get('second').disabled,true);
 pending[1]();await second;assert.equal(f.retryingMessages.size,0);
 assert.equal(buttons.get('first').textContent,'!');assert.equal(buttons.get('second').textContent,'↻');
 delete f.window.PipiChatReadiness;
 await f.retryMessage('first');assert.deepEqual(calls,['first','second']);assert.equal(f.retryingMessages.size,0);
});
