'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8'),start=source.indexOf('  function openIncomingChat('),end=source.indexOf('  window.PipiChatNotice?.connect(',start),handler=source.slice(start,end);
function fixture(options={}){const calls=[],forms=options.forms||[],context=vm.createContext({roleById:id=>id==='friend'?{id}:null,modalSaveInProgress:false,recordingSession:null,dictationBusy:false,modalOpen:!!options.modal,authEpoch:1,route:{name:'chats'},overlay:{querySelector:()=>null,querySelectorAll:()=>forms},view:{dataset:{},querySelector:()=>null,querySelectorAll:()=>forms},window:{},overlayStack:{prepareNavigation(){}},navStack:[],toast:text=>calls.push(['toast',text]),showView:(name,arg)=>calls.push(['view',name,arg]),closeModal:notify=>calls.push(['close',notify]),afterOverlayBack:async()=>calls.push(['settled']),confirmDialog:(title,description,action,label,settings)=>calls.push(['confirm',{title,description,action,label,settings}]),editableFormState:form=>form.current,...options});vm.runInContext(handler,context);return {context,calls,open:()=>context.openIncomingChat('friend')};}
function form(dataset={},options={}){return {id:'editor',dataset,querySelector:()=>({}),elements:[{name:'note',type:'text',value:'new',defaultValue:'old'}],...options};}

test('incoming chat: a clean page opens directly and missing contacts do not navigate',()=>{const f=fixture();assert.equal(f.open(),true);assert.deepEqual(f.calls,[['view','chat','friend']]);assert.equal(f.context.openIncomingChat('gone'),false);assert.equal(f.calls.length,1);});

test('a single incoming banner replaces the current chat even with an unfinished draft',()=>{
  for(const draft of [{},{composeText:'还差一句'},{quoteId:'m1'},{composeImage:'local-image'},{composeStickerId:'sticker'}]){
    const visits=[];
    const {context}=fixture({route:{name:'chat',arg:'writing'},composeText:'',composeImage:'',composeStickerId:'',quoteId:'',...draft,
      showView:(...args)=>visits.push(args)});
    assert.equal(context.openIncomingChat('friend',{fromBanner:true}),true);
    assert.equal(context.openIncomingChat('friend',{cold:false}),true);
    assert.deepEqual(visits,[['chat','friend',false,true],['chat','friend',false,true]]);
    for(const [key,value] of Object.entries(draft))assert.equal(context[key],value);
  }
});

test('a summary opens the unread conversations without selecting a friend, preserving editor guards',async()=>{
  const f=fixture({forms:[form()],chatFilter:'pinned',chatsReturn:320});
  assert.equal(f.context.openIncomingChat(null,{unreadList:true}),true);
  assert.equal(f.calls[0][0],'confirm');assert.equal(f.context.chatFilter,'pinned');
  await f.calls[0][1].action(()=>true);
  assert.deepEqual(f.calls.at(-1),['view','chats',undefined]);
  assert.equal(f.context.chatFilter,'unread');assert.equal(f.context.chatsReturn,0);
  const busy=fixture({recordingSession:{},chatFilter:'all'});
  assert.equal(busy.context.openIncomingChat(null,{unreadList:true}),false);
  assert.equal(busy.calls[0][0],'toast');assert.equal(busy.context.chatFilter,'all');
});

test('incoming chat: payment forms default to discard and save their interrupt draft before leaving',()=>{const saved=[],f=fixture({modal:true,forms:[form({paymentForm:'transfer'},{savePaymentDraft:()=>saved.push('draft')})]});assert.equal(f.open(),true);assert.deepEqual(saved,['draft']);assert.deepEqual(f.calls,[['view','chat','friend']]);});

test('incoming chat: explicit temporary forms discard, while an explicit payment confirm policy wins',()=>{const temporary=fixture({forms:[form({leavePolicy:'discard'})]});assert.equal(temporary.open(),true);assert.equal(temporary.calls[0][0],'view');const payment=fixture({forms:[form({paymentForm:'transfer',leavePolicy:'confirm'})]});assert.equal(payment.open(),true);assert.equal(payment.calls[0][0],'confirm');});

test('incoming chat: dirty editors offer continue-editing and neutral discard without changing read state',()=>{const f=fixture({forms:[form()]});assert.equal(f.open(),true);const request=f.calls[0][1];assert.equal(request.title,'有未保存的修改');assert.equal(request.label,'放弃并查看消息');assert.equal(request.settings.cancelLabel,'继续编辑');assert.equal(request.settings.destructive,false);assert.equal(f.calls.length,1);});

test('incoming chat: custom life/model dirty state participates, and restored original values are clean',()=>{for(const name of ['providers','role-config'])for(const dirty of [false,true]){const f=fixture({route:{name,arg:'friend'},window:{PipiModels:{hasUnsavedDraft:()=>dirty},PipiLife:{hasUnsavedDraft:()=>dirty}}});f.open();assert.equal(f.calls[0][0],dirty?'confirm':'view');}});

test('incoming chat: save, recording and declared block policies keep the current screen',()=>{for(const options of [{modalSaveInProgress:true},{recordingSession:{}},{dictationBusy:true},{forms:[form({leavePolicy:'block'})]},{view:{querySelector:()=>({}),querySelectorAll:()=>[]}}]){const f=fixture(options);assert.equal(f.open(),false);assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],'toast');}});

test('incoming chat: discard waits for overlay history before opening, and a changed account rejects late completion',async()=>{for(const changed of [false,true]){let settle;const f=fixture({forms:[form()],afterOverlayBack:()=>new Promise(resolve=>settle=resolve)});f.open();const pending=f.calls[0][1].action(()=>true);assert.deepEqual(f.calls.slice(1),[['close',false]]);if(changed)f.context.authEpoch++;settle();await pending;assert.equal(f.calls.some(call=>call[0]==='view'),!changed);}});

test('incoming chat: obsolete confirmation or account never closes the new page',async()=>{for(const changed of [false,true]){const f=fixture({forms:[form()]});f.open();if(changed)f.context.authEpoch++;await f.calls[0][1].action(()=>false);assert.equal(f.calls.length,1);}});


test('incoming chat: accepting discard clears only the active model or friend editor',async()=>{
 for(const name of ['providers','role-config']){const dropped=[],f=fixture({route:{name,arg:'friend'},window:{PipiModels:{hasUnsavedDraft:()=>true,reset:()=>dropped.push('models')},PipiLife:{hasUnsavedDraft:()=>true,discardDraft:id=>dropped.push(id)}}});f.open();await f.calls[0][1].action(()=>true);assert.deepEqual(dropped,[name==='providers'?'models':'friend']);assert.equal(f.calls.at(-1)[0],'view');}
});
