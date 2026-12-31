'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {appFunction}=require('./fixtures/app-source.cjs');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');

test('changing friends on role-config confirms the draft even when the route name stays the same',()=>{
  const prompts=[],scope=vm.createContext({window:{},modalSaveInProgress:false,modalOpen:false,route:{name:'role-config',arg:'alice'},hasPageDraft:()=>true,confirmPageLeave:leave=>prompts.push(leave)});
  vm.runInContext(appFunction('showView','app'),scope);
  scope.showView('role-config',{roleId:'bob'});
  assert.equal(prompts.length,1);assert.equal(scope.route.arg,'alice');
});

test('小窗顶部返回收起原好友，先退弹层，不允许切去好友列表或另一人',()=>{
  let collapsed=0,overlay=true;
  const scope=vm.createContext({
    window:{PipiAndroidPage:{bubbleRole:'alice',collapseBubble(){collapsed++;return true;}}},
    route:{name:'chat',arg:'alice'},modalSaveInProgress:false,modalOpen:false,
    hasPageDraft:()=>false,overlayBackPending:false,overlayStack:{back(){const handled=overlay;overlay=false;return handled;}},
    navStack:[{name:'chats'}],history:{back(){assert.fail('小窗不应进入主窗口列表');}}
  });
  vm.runInContext(appFunction('showView','app')+'\n'+appFunction('goBack','app'),scope);
  scope.goBack();assert.equal(collapsed,0);
  scope.goBack();assert.equal(collapsed,1);
  scope.showView('chats');scope.showView('chat','bob');
  assert.equal(collapsed,3);assert.deepEqual(scope.route,{name:'chat',arg:'alice'});
});

test('ordinary Back confirms dirty configuration before either a history traversal or empty-stack fallback',()=>{
  for(const stack of [[],[{name:'chats'}]]){
    let dirty=true,back=0,prompts=0,destination='';
    const scope=vm.createContext({overlayBackPending:false,overlayStack:{back:()=>false},hasPageDraft:()=>dirty,confirmPageLeave:leave=>{prompts++;scope.confirm=leave;},navStack:stack,history:{back(){back++;}},route:{name:'providers'},showView:name=>destination=name});
    vm.runInContext(appFunction('goBack','app'),scope);scope.goBack();
    assert.equal(prompts,1);assert.equal(back,0);assert.equal(destination,'');
    dirty=false;scope.confirm();
    assert.equal(back,stack.length?1:0);assert.equal(destination,stack.length?'':'chats');
  }
});

test('system Back between two friends on role-config restores the current history entry and confirms the draft',()=>{
  let listener,prompts=0,pushed=0,navigated=0;
  const scope=vm.createContext({window:{addEventListener(_event,handler){listener=handler;}},history:{replaceState(){},pushState(){pushed++;}},route:{name:'role-config',arg:'alice'},navStack:[],overlayBackPending:false,bootStale:false,childDialog:null,modalOpen:false,chatSelection:null,viewStack:null,hasPageDraft:()=>true,confirmPageLeave:()=>prompts++,closeChatPanel:()=>false,showView:()=>navigated++});
  const line=source.match(/^  history\.replaceState\(.*window\.addEventListener\('popstate'.*$/m)[0];
  vm.runInContext(line,scope);listener({state:{route:{name:'role-config',arg:'bob'},stack:[]}});
  assert.equal(prompts,1);assert.equal(pushed,1);assert.equal(navigated,0);assert.equal(scope.route.arg,'alice');
});

test('sendMessage onStored clears matching saved draft after quick leave, keeps newer draft and guards authEpoch',async()=>{
  let onStored,scheduled=0,rendered=0,resetCount=0;
  const layer={dataset:{route:'chat',chatRole:'alice'}};
  const otherLayer={dataset:{route:'chat',chatRole:'bob'}};
  const scheduleCalls=[];
  const drafts=new Map([['alice',{text:'刚发出的字',image:'',stickerId:'',quote:''}]]);
  const histories=new Map([['alice',{undo:[]}]]);
  const scope=vm.createContext({
    authEpoch:1,
    route:{name:'chat',arg:'alice'},
    composeText:'刚发出的字',composeImage:'',composeImageMeta:null,composeStickerId:'',quoteId:'',composeComposing:false,
    chatImageSequence:1,panel:'',keepEmoji:false,composerSelection:{start:0,end:0},forceBottomRole:'',
    drafts,composerHistories:histories,chatScrolls:new Map(),
    preparingSends:new Map(),pendingSends:new Map(),
    canSendComposerDraft:()=>true,sessionWritable:()=>true,mayQueueChat:()=>true,onlineForChat:()=>false,needsChatModel:()=>false,
    roleById:id=>id==='alice'?{id}:null,quotedMessage:()=>null,
    crypto:{randomUUID:()=>'req-1'},toast:()=>{},scheduleRender:()=>rendered++,
    view:{querySelector:()=>null},paintImagePreview:()=>{},updateComposer:()=>{},
    viewStack:{invalidate(predicate){for(const node of [layer,otherLayer]){if(!predicate||predicate(node))node.dataset.keepAliveDirty='true';}}},
    window:{PipiEngine:{resetActivity:()=>resetCount++},PipiPageState:{schedule:opt=>{scheduled++;scheduleCalls.push(opt);}}},
    submitOutgoing:(_item,cb)=>{onStored=cb;}
  });
  vm.runInContext(appFunction('sendMessage','app'),scope);
  await scope.sendMessage(true,false);
  assert.equal(typeof onStored,'function');
  // User immediately left chat before IndexedDB write finished.
  scope.route={name:'chats',arg:undefined};
  onStored();
  assert.equal(drafts.has('alice'),false);
  assert.equal(histories.has('alice'),false);
  assert.equal(layer.dataset.keepAliveDirty,'true');
  assert.equal(otherLayer.dataset.keepAliveDirty,undefined);
  assert.equal(resetCount,1);
  assert.equal(scheduled,1);
  assert.equal(scheduleCalls[0]?.immediate,true);
  assert.equal(rendered,1);

  // If user replaced the draft before onStored ran, keep the newer draft untouched.
  drafts.set('alice',{text:'新的草稿',image:'',stickerId:'',quote:''});
  histories.set('alice',{undo:['new']});
  delete layer.dataset.keepAliveDirty;
  onStored();
  assert.equal(drafts.get('alice').text,'新的草稿');
  assert.equal(histories.has('alice'),true);
  assert.equal(layer.dataset.keepAliveDirty,undefined);

  // If account switched before onStored ran, touch nothing.
  drafts.set('alice',{text:'刚发出的字',image:'',stickerId:'',quote:''});
  scope.authEpoch=2;
  onStored();
  assert.equal(drafts.get('alice').text,'刚发出的字');
});

test('browser: send then leave before outbox commit clears draft on detached chat-info return and on chats list',{timeout:30000},async t=>{
  const os=require('node:os'),fsp=require('node:fs/promises');
  const execPath=process.env.PIPI_BROWSER_EXECUTABLE||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if(!fs.existsSync(execPath)){t.skip('browser executable not available');return;}
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
  const S=require('../lib/state.cjs'),{createApp}=require('../server.cjs');
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'pipi-quick-leave-'));
  let app,browser,context;
  try{
    const initial=S.initial();
    S.apply(initial,'role.save',{name:'秒切测试好友',momentsAutoEnabled:false});
    initial.settings.ai.sources=[{id:'src',name:'Mock',baseUrl:'https://example.invalid/v1',key:'mock-key',protocol:'openai-compatible'}];
    initial.settings.ai.models=[{id:'m1',sourceId:'src',model:'mock-chat',kind:'chat',capabilities:['text']}];
    initial.settings.ai.assign.chat='m1';
    const roleId=initial.roles[0].id;
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false});
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    browser=await chromium.launch({headless:true,executablePath:execPath});
    context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];let sendCount=0;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(new URL(req.url()).pathname==='/api/chat/send')sendCount++;});
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('.first-notice').waitFor({state:'detached'});
    await page.locator('[name=displayName]').fill('秒切验收');
    await page.locator('[name=password]').fill('Quick-Leave-2026');
    await page.locator('[name=confirmPassword]').fill('Quick-Leave-2026');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    // Deterministically pause only queued outbox puts until after navigation settles.
    await page.evaluate(()=>{
      const orig=window.PipiLocalCache.outbox.bind(window.PipiLocalCache);
      window.__holdQueuedOutbox=true;
      window.__queuedGate={started:false,release:null};
      window.PipiLocalCache.outbox=(scope,command)=>{
        if(window.__holdQueuedOutbox&&command?.op==='put'&&command.row?.phase==='queued'){
          window.__queuedGate.started=true;
          return new Promise(resolve=>{
            window.__queuedGate.release=()=>resolve(orig(scope,command));
          });
        }
        return orig(scope,command);
      };
    });

    // Scenario A: forward navigation chat -> chat-info genuinely detaches the kept-alive chat layer.
    await page.evaluate(id=>window.Pipi.showView('chat',id),roleId);
    const input=page.locator('#compose-text');
    await input.waitFor();
    await input.fill('子页不留草稿');
    await page.locator('#compose-form [type=submit]').click();
    await page.waitForFunction(()=>window.__queuedGate.started===true);
    await page.evaluate(id=>window.Pipi.showView('chat-info',id),roleId);
    await page.locator('#view[data-route=chat-info]').waitFor();
    // Wait until viewStack transition finishes and detaches the chat layer from the live DOM.
    await page.waitForFunction(()=>document.querySelector('.view-stack-layer[data-route="chat"]')===null);
    assert.equal(sendCount,0,'send must not start while queued outbox put is held');
    await page.evaluate(()=>{window.__queuedGate.started=false;const rel=window.__queuedGate.release;window.__queuedGate.release=null;rel?.();});
    await page.waitForFunction(()=>window.Pipi.getState().messages.some(m=>m.content==='子页不留草稿'),null,{timeout:5000});
    assert.equal(sendCount,1,'first message must be sent exactly once');
    await page.evaluate(()=>window.Pipi.goBack());
    await page.locator('#view[data-route=chat] #compose-text').waitFor();
    const afterSubpage=await page.locator('#compose-text').evaluate(el=>el.innerText.replace(/\n$/,'').trim());
    assert.equal(afterSubpage,'','returning to detached kept-alive chat after off-chat commit must show empty composer');

    // Scenario B: chat -> goBack() -> chats shows [草稿] while held, clears it once committed.
    await page.locator('#compose-text').fill('列表不留草稿');
    await page.locator('#compose-form [type=submit]').click();
    await page.waitForFunction(()=>window.__queuedGate.started===true);
    await page.evaluate(()=>window.Pipi.goBack());
    await page.locator('#view[data-route=chats]').waitFor();
    const heldRowText=await page.locator('[data-open-chat="'+roleId+'"]').innerText();
    assert.ok(heldRowText.includes('[草稿]'),'expected [草稿] badge while queued outbox put is still held: '+heldRowText);
    await page.evaluate(()=>{window.__holdQueuedOutbox=false;window.__queuedGate.started=false;const rel=window.__queuedGate.release;window.__queuedGate.release=null;rel?.();});
    await page.waitForFunction(id=>!document.querySelector('[data-open-chat="'+id+'"]')?.innerText.includes('[草稿]'),roleId,{timeout:5000});
    await page.waitForFunction(()=>window.Pipi.getState().messages.some(m=>m.content==='列表不留草稿'),null,{timeout:5000});
    assert.equal(sendCount,2,'both messages must be sent exactly once');
    await page.evaluate(id=>window.Pipi.showView('chat',id),roleId);
    await page.locator('#compose-text').waitFor();
    const afterList=await page.locator('#compose-text').evaluate(el=>el.innerText.replace(/\n$/,'').trim());
    assert.equal(afterList,'','re-entering chat from chats list must show empty composer');
    assert.deepEqual(errors,[]);
  }finally{
    await context?.close();
    await browser?.close();
    await app?.close();
    await fsp.rm(dir,{recursive:true,force:true});
  }
});
