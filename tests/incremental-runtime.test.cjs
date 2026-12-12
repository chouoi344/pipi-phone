// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const Sync=require('../public/state-sync.js'),app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
function productFunction(name){const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(app);assert.ok(match,name);const rest=app.slice(match.index+match[0].length),end=/\n  (?:async )?function /.exec(rest);assert.ok(end,name);return app.slice(match.index,match.index+match[0].length+end.index);}

test('runtime maps group 50k messages once, preserve untouched roles and avoid wallet rebuilds on metadata-only state',()=>{
 const index=Sync.createIndex(),a={id:'a'},b={id:'b'},transaction={id:'payment',status:'pending'};
 const state={roles:[a,b],messages:Array.from({length:50000},(_,i)=>({id:'m'+i,roleId:i%2?'b':'a'})),wallet:{transactions:[transaction]}};
 const initial=index.read(state),byId=initial.messagesById,rowsA=initial.messagesByRole.get('a'),rowsB=initial.messagesByRole.get('b'),transactions=initial.transactionsById;
 assert.equal(byId.size,50000);assert.equal(rowsA.length,25000);assert.equal(rowsB.length,25000);assert.equal(initial.rolesById.get('a'),a);assert.equal(transactions.get('payment'),transaction);
 const metadata=index.read({...state,revision:1,profile:{name:'new'}});assert.equal(metadata.messagesById,byId);assert.equal(metadata.transactionsById,transactions);
 const updated={...state.messages[0],content:'changed'},next=index.read({...state,messages:state.messages.map((message,i)=>i?message:updated)});
 assert.equal(next.messagesByRole.get('b'),rowsB);assert.notEqual(next.messagesByRole.get('a'),rowsA);assert.equal(next.messagesById.get('m0'),updated);assert.equal(next.transactionsById,transactions);
 index.clear();assert.equal(next.messagesById.size,0);assert.equal(next.transactionsById.size,0);
 const other=index.read({roles:[],messages:[],wallet:{transactions:[]}});assert.equal(other.rolesById.size,0);assert.equal(other.messagesByRole.size,0);
});

test('120 visible bubbles reuse HTML; one append/edit, payment status or transcript change renders exactly its affected bubble',()=>{
 const context=vm.createContext({Sync,window:{PipiEngine:{isTyping:()=>false},PipiEmoji:[]}});
 vm.runInContext(`let state={profile:{name:'Me'},roles:[{id:'alice',name:'Alice'}],messages:Array.from({length:120},(_,i)=>({id:'m'+i,roleId:'alice',sender:'user',type:'text',status:'sent',createdAt:i*1000,content:'text '+i})),wallet:{transactions:[{id:'tx',roleId:'alice',status:'pending',amountCents:300}]}};
 state.messages[118]={...state.messages[118],type:'transfer',meta:{transactionId:'tx'}};state.messages[119]={...state.messages[119],type:'voice',meta:{durationMs:1000,transcript:'saved voice'}};
 const displayMessages=rows=>rows;const route={arg:'alice'},runtimeIndex=Sync.createIndex(),messagesForRole=id=>runtimeIndex.read(state).messagesByRole.get(id)||[],messageById=id=>runtimeIndex.read(state).messagesById.get(id),transactionById=id=>runtimeIndex.read(state).transactionsById.get(id);
 const chatHistoryPageSize=120,chatHistoryWindows=new Map(),chatScrolls=new Map(),chatRowHTML=new Map(),transcriptViews=new Map(),retryingMessages=new Set();let calls=0,focusMessageId='',forceBottomRole='',chatSelection=null;const pendingSends=new Map(),failedSends=new Map();
 const esc=value=>String(value??''),richText=value=>{calls++;return esc(value);},linkedMessageText=richText,safeImage=()=>false,roleById=id=>state.roles.find(role=>role.id===id),roleName=role=>role.name,shortTime=()=>'',avatar=()=>'',icons={},transferCardMark='',redpacketCardMark='',renderVoiceTranscript=m=>transcriptViews.get(m.id)?.expanded?'TRANSCRIPT':'',speechIndicator=()=>'';
 ${productFunction('renderChat')}
 globalThis.ui={render(){calls=0;const rows=renderChat(true);return {calls,html:rows.map(row=>row[1]).join(''),cached:chatRowHTML.size};},metadata(){state={...state,revision:1};},append(){state={...state,messages:[...state.messages,{id:'new',roleId:'alice',type:'text',sender:'user',status:'sent',content:'new',createdAt:120000}]};},edit(){state={...state,messages:state.messages.map(message=>message.id==='m100'?{...message,content:'edited'}:message)};},payment(status){state.wallet.transactions[0].status=status;},transcript(){transcriptViews.set('m119',{expanded:true});},selection(){chatSelection={ids:new Set()};},select(){chatSelection.ids.add('m100');}};`,context);
 assert.equal(context.ui.render().calls,120);context.ui.metadata();assert.equal(context.ui.render().calls,0);
 context.ui.append();assert.equal(context.ui.render().calls,1);assert.equal(context.ui.render().calls,0);assert.equal(context.ui.render().cached,120);
 context.ui.edit();assert.equal(context.ui.render().calls,1);
 context.ui.payment('received');let result=context.ui.render();assert.equal(result.calls,1);assert.match(result.html,/已被接收/);
 context.ui.transcript();result=context.ui.render();assert.equal(result.calls,1);assert.match(result.html,/TRANSCRIPT/);
 context.ui.selection();assert.equal(context.ui.render().calls,120);context.ui.select();result=context.ui.render();assert.equal(result.calls,1);assert.match(result.html,/message-selected/);
});

test('background timer shares the sync gate and never translates HTTP business errors into offline probes',async()=>{
 const timers=[],requests=[],context=vm.createContext({sessionWritable:()=>true,bootBlocked:false,bootProblem:'',timers,requests,streamChecks:0,console,setInterval:(callback,ms)=>{timers.push({callback,ms});}});
 const start=app.lastIndexOf('  setInterval(async()=>{'),end=app.indexOf('  window.Pipi.rolePanelAvailable',start);assert.ok(start>0&&end>start);
 vm.runInContext(`let healthy=true,state={revision:7},recordingSession=null,composeComposing=false,searchComposing=false;const document={hidden:false},window={PipiEngine:{recoverStaleFeed:()=>streamChecks++,connectionHealthy:()=>healthy}};async function resumeStateSync(){requests.push('shared sync');}${app.slice(start,end)}globalThis.ui={healthy:value=>healthy=value,hidden:value=>document.hidden=value};`,context);
 assert.equal(timers.length,1);assert.equal(timers[0].ms,15000);
 for(let i=0;i<10;i++)await timers[0].callback();assert.equal(requests.length,0);
 context.bootProblem='服务器异常';context.ui.healthy(false);await timers[0].callback();assert.deepEqual(requests,['shared sync']);assert.ok(context.streamChecks>0);
 const checks=context.streamChecks;context.ui.hidden(true);await timers[0].callback();assert.equal(requests.length,1);assert.equal(context.streamChecks,checks);
 assert.doesNotMatch(app.slice(start,end),/connection\.probe|api\('/);
});

test('restored chats distinguish an unconfigured model from an incomplete local copy',()=>{
 const f=vm.createContext({state:{settings:{ai:{assign:{}}}},window:{PipiStateSync:{needsMetadata:()=>true}}});
 vm.runInContext(productFunction('needsChatModel')+productFunction('modelGuide'),f);
 assert.equal(f.modelGuide(),'');
 f.state.settings.ai.cachedChatReady=true;
 assert.equal(f.modelGuide(),'');
 f.state.settings.ai.cachedChatReady=false;
 assert.match(f.modelGuide(),/configure-chat-model/);
 f.state.settings.ai.assign.chat='new';
 assert.equal(f.modelGuide(),'');
});

test('empty chats keep one friend CTA and only an unconfigured chat shows model guidance',()=>{
 const f=vm.createContext({state:{settings:{ai:{assign:{chat:''}}}}});
 vm.runInContext(`${productFunction('needsChatModel')}${productFunction('systemNoticeText')}${productFunction('preview')}${productFunction('modelGuide')}${productFunction('renderEmptyChats')}`,f);
 const home=f.renderEmptyChats();
 assert.doesNotMatch(home,/model-guide|configure-chat-model|模型/);
 assert.equal((home.match(/data-action="add-role"/g)||[]).length,1);
 assert.equal((f.modelGuide().match(/data-action="configure-chat-model"/g)||[]).length,1);
 const welcome={sender:'system',type:'text',content:'你已添加了“阿宁”，现在可以开始聊天了。'};
 assert.equal(f.preview(welcome),'你已添加了“阿宁”。');
 for(const sender of ['user','assistant'])assert.equal(f.preview({...welcome,sender}),welcome.content);
 assert.equal(f.preview({...welcome,meta:{kind:'pat'}}),welcome.content);
 f.state.settings.ai.assign.chat='active';
 assert.equal(f.modelGuide(),'');
 assert.equal(f.preview(welcome),welcome.content);
 assert.equal(f.renderEmptyChats(),home);
});

test('conversation back previews render only the viewport neighborhood and discard measurements from another account or skin',()=>{
 const context=vm.createContext({Sync,displayMessages:rows=>rows,displayRole:role=>role});
 vm.runInContext(`const state={roles:Array.from({length:200},(_,i)=>({id:'r'+i,name:'Role '+i,pinned:i<10,unread:i%3?0:2})),messages:Array.from({length:200},(_,i)=>({id:'m'+i,roleId:'r'+i,createdAt:i}))};let authEpoch=1,calls=0,chatFilter='all';const view={clientWidth:390},document={documentElement:{dataset:{skin:'classic'}}},window={PipiStateSync:Sync},icons={search:''};const esc=value=>value,header=()=>'<header>WeChat</header>',iconButton=()=>'',tabbar=()=>'<nav></nav>';function renderConversation(role){calls++;return '<div data-role="'+role.id+'"></div>';}
 ${productFunction('conversationOrder')}
 let chatsPreviewMetrics;
 ${productFunction('conversationTitle')}
 ${productFunction('visibleUnreadCount')}${productFunction('renderEmptyChats')}
 ${productFunction('renderChatsPreview')}
 globalThis.ui={preview(top,height){calls=0;const result=renderChatsPreview(top,height);return {...result,calls};},measure(){chatsPreviewMetrics={epoch:1,skin:'classic',width:390,chrome:'<header>cached</header><nav class="classic-chat-filters"><button data-filter="all" aria-pressed="true">全部</button><button data-filter="unread" aria-pressed="false">未读</button></nav>',tabs:'<nav></nav>',heights:new Map(state.roles.map(role=>[role.id,73])),groupExtra:0};},otherAccount(){authEpoch++;},otherSkin(){document.documentElement.dataset.skin='waterdrop';},unread(){chatFilter='unread';},empty(){state.roles=[];state.messages=[];}};`,context);
 let preview=context.ui.preview(6000,600);assert.equal(preview.scrollTop,0);assert.ok(preview.calls<20);assert.equal(preview.calls,preview.rowCount);
 context.ui.measure();preview=context.ui.preview(6000,600);assert.equal(preview.scrollTop,6000);assert.ok(preview.calls<=27);assert.match(preview.html,/data-preview-spacer/);assert.match(preview.html,/<header>cached/);
 context.ui.unread();preview=context.ui.preview(6000,600);assert.ok(preview.calls<=27);assert.match(preview.html,/data-filter="unread" aria-pressed="true"/);assert.match(preview.html,/data-filter="all" aria-pressed="false"/);assert.match(preview.html,/<header>cached/);assert.equal((preview.html.match(/class="classic-chat-filters"/g)||[]).length,1);
 context.ui.otherAccount();assert.equal(context.ui.preview(6000,600).scrollTop,0);context.ui.otherSkin();assert.equal(context.ui.preview(6000,600).scrollTop,0);
 context.ui.empty();preview=context.ui.preview(0,600);assert.match(preview.html,/暂无聊天/);assert.match(preview.html,/data-action="add-role"/);assert.doesNotMatch(preview.html,/model-guide|configure-chat-model/);assert.doesNotMatch(preview.html,/还没有置顶聊天/);assert.equal(preview.calls,0);
});

test('visited chat rows retain paint without scroll-exit writes; long conversation lists continue skipping offscreen rows',()=>{
 const observers=[],context=vm.createContext({observers,IntersectionObserver:class{constructor(callback,options){this.callback=callback;this.options=options;this.observed=[];this.removed=[];observers.push(this);}observe(row){this.observed.push(row);}unobserve(row){this.removed.push(row);}disconnect(){this.disconnected=true;}}});
 vm.runInContext(`const containedRows=new WeakSet();${productFunction('observeListRows')}globalThis.observe=observeListRows;`,context);
 function row(){let value='auto',writes=0;return {style:{get contentVisibility(){return value;},set contentVisibility(next){writes++;value=next;}},writes:()=>writes};}
 const chat={id:'chat-messages',clientHeight:600,dataset:{},isConnected:true},message=row();context.observe(chat,[message]);context.observe(chat,[message]);assert.equal(observers[0].observed.length,1);
 observers[0].callback([{target:message,isIntersecting:true}]);assert.equal(message.style.contentVisibility,'visible');assert.equal(message.writes(),1);assert.deepEqual(observers[0].removed,[message]);
 observers[0].callback([{target:message,isIntersecting:false}]);assert.equal(message.style.contentVisibility,'visible');assert.equal(message.writes(),1);
 const conversations={id:'',clientHeight:600,dataset:{},isConnected:true},conversation=row();context.observe(conversations,[conversation]);observers[1].callback([{target:conversation,isIntersecting:true}]);observers[1].callback([{target:conversation,isIntersecting:false}]);assert.equal(conversation.style.contentVisibility,'auto');assert.equal(conversation.writes(),2);assert.equal(observers[1].removed.length,0);
 const previous=chat.rowVisibility;chat.rowVisibility=null;previous.callback([{target:message,isIntersecting:false}]);assert.equal(message.writes(),1);
 conversations.isConnected=false;observers[1].callback([{target:conversation,isIntersecting:true}]);assert.equal(observers[1].disconnected,true);assert.equal(conversation.writes(),2);
});

test('reapplying the same skin leaves visited rows warm instead of invalidating their containment',()=>{
 const observers=[],context=vm.createContext({observers,CSS:{supports:()=>true},IntersectionObserver:class{},MutationObserver:class{constructor(callback){this.callback=callback;observers.push(this);}observe(){}},document:{documentElement:{dataset:{skin:'classic'}}},window:{addEventListener(){}},view:{}});
 const start=app.indexOf('  const containedRows='),end=app.indexOf('  const clockFormat=',start);assert.ok(start>0&&end>start);
 vm.runInContext(`let invalidations=0;${app.slice(start,end)}invalidateListRows=()=>invalidations++;globalThis.ui={skin(value){document.documentElement.dataset.skin=value;observers[0].callback([]);},count:()=>invalidations};`,context);
 context.ui.skin('classic');assert.equal(context.ui.count(),0);context.ui.skin('waterdrop');assert.equal(context.ui.count(),1);context.ui.skin('waterdrop');context.ui.skin('waterdrop');assert.equal(context.ui.count(),1);context.ui.skin('classic');assert.equal(context.ui.count(),2);
});
