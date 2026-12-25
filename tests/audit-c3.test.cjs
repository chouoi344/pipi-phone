// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),D=require('../lib/engine/delivery.cjs');
const Selfie=R.get('selfie');

function fixture(){
  const s=S.initial();
  for(const name of ['甲','乙'])S.apply(s,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false});
  R.ensure(s);
  return s;
}
const restore=s=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},S.initial());
const plan=(s,extra={})=>Selfie.buildPhotoPlan(s,s.roles[0],{count:4,stitchSchedule:false,...extra}).shots.length;

test('F-36 新设置只收 1 到 4 的整数，旧小数保留原档并以原先实际张数规划',()=>{
  const s=fixture();
  for(const n of [1,2,3,4]){
    R.apply(s,'selfie',{maxGroupCount:n});
    assert.equal(plan(s),n);
    assert.equal(R.values(s,'selfie').maxGroupCount,n);
  }
  for(const n of [0,5,1.9,NaN,Infinity,'','2',null]){
    assert.throws(()=>R.apply(s,'selfie',{maxGroupCount:n}),{status:400,code:'VALIDATION'});
    assert.equal(plan(s),4);
  }
  s.settings.modules.selfie.maxGroupCount=1.9;
  const old=restore(s);
  assert.equal(R.values(old,'selfie').maxGroupCount,1);
  assert.equal(plan(old,{shotPlan:[{angle:'正面'}]}),1);
  R.apply(old,'selfie',{enabled:false});
  assert.equal(restore(old).settings.modules.selfie.maxGroupCount,1.9);
  assert.throws(()=>R.apply(old,'selfie',{maxGroupCount:1.9}),{status:400});
  R.apply(old,'selfie',{maxGroupCount:2});
  assert.equal(plan(restore(old)),2);
  for(const n of [0,4.1,'1.9',null]){
    s.settings.modules.selfie.maxGroupCount=n;
    assert.throws(()=>restore(s),{status:400});
  }
});

test('A6 F-34 旧设置恢复后，分段词不受断句字数限制',()=>{
  const s=fixture(),text='（挥手）等，等我。快到了。',n=[...text].length;
  s.settings.modules.segments={splitMode:'words',splitWords:'。',noSplitAbove:n-1,cleanupPattern:''};
  const old=restore(s);
  assert.deepEqual(D.split(text,R.values(old,'segments')),['（挥手）等，等我','快到了']);
  for(const splitMode of ['regex','words']){
    for(const noSplitAbove of [n-1,n,n+1]){
      const settings=R.apply(old,'segments',{splitMode,noSplitAbove});
      const parts=D.split(text,settings),limited=splitMode==='regex'&&noSplitAbove<n;
      assert.equal(parts.length,limited?1:2);
      assert.equal(parts.join(''),splitMode==='words'?text.replaceAll('。',''):text);
      assert.deepEqual(D.split(text,{...settings,enabled:false,cleanupPattern:'，。'}),[text]);
    }
  }
  assert.deepEqual(D.split(text,{splitMode:'words',splitWords:'',cleanupPattern:'，。'}),[text]);
});

test('A6 F-34 长文清理与空规则沿用旧版，过渡设置不再显示、保存或影响旧档',()=>{
  const s=fixture(),text='（点头）好，明天见。到了，叫我。';
  s.settings.modules.segments={splitMode:'regex',noSplitAbove:5,cleanupPattern:'，。',wordsRespectLimit:true,cleanupScope:'end'};
  const old=restore(s),legacy=R.values(old,'segments');
  for(const key of ['cleanupScope','wordsRespectLimit']){
    assert.equal(R.get('segments').settings.some(setting=>setting.key===key),false);
    assert.equal(Object.hasOwn(legacy,key),false);
    assert.equal(Object.hasOwn(old.settings.modules.segments,key),false);
    assert.equal(Object.hasOwn(R.values(s,'segments'),key),false);
    assert.throws(()=>R.apply(s,'segments',{[key]:s.settings.modules.segments[key]}),{status:400});
  }
  assert.deepEqual(D.split(text,legacy),['（点头）好明天见到了叫我']);
  assert.deepEqual(D.split(text,{...legacy,noSplitAbove:150}),['（点头）好明天见','到了叫我']);
  assert.deepEqual(D.split(text,{...legacy,splitMode:'words',splitWords:'。'}),['（点头）好明天见','到了叫我']);
  assert.deepEqual(D.split(text,{...legacy,cleanupPattern:''}),[text]);
  assert.deepEqual(D.split(text,{...legacy,noSplitAbove:150,sentencePattern:'没匹配'}),[text]);
  assert.deepEqual(D.split(text,R.values(restore(old),'segments')),['（点头）好明天见到了叫我']);
  assert.throws(()=>R.apply(s,'segments',{cleanupPattern:'['}),{status:400});
});

test('F-17 同一好友逆序、改写草稿、切换好友和离开页面时忽略迟到的结果与错误',async()=>{
  const state=fixture(),[a,b]=state.roles,requests=[],errors=[];
  let owner={},form;
  const tab={dataset:{memTab:'recall'}};
  const document={querySelector:q=>q==='#view'?owner:q==='#lm-recall-form'?form:null,
    querySelectorAll:q=>q==='[data-mem-tab]'?[tab]:[]};
  const window={Pipi:{getState:()=>state,esc:String,icons:{},refresh(){},toast:x=>errors.push(x),
    api(){const p=Promise.withResolvers();requests.push(p);return p.promise;}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8'),{window,document});
  const engine=window.PipiEngine,render=id=>engine.render('memories',id);
  const visit=id=>{
    owner={};form={elements:{query:{value:''}}};
    engine.bind('memories',id);tab.onclick();
  };
  const input=q=>{form.elements.query.value=q;form.elements.query.oninput?.();};
  const submit=q=>{input(q);form.onsubmit({preventDefault(){}});return requests.at(-1);};
  const finish=async(req,content)=>{
    if(content)req.resolve({cards:[{content}]});else req.reject(Error('过时的错误'));
    await new Promise(resolve=>setImmediate(resolve));
  };
  visit(a.id);
  const first=submit('早'),second=submit('晚');
  await finish(second,'后问的答案');await finish(first,'先问的答案');
  assert.match(render(a.id),/后问的答案/);assert.doesNotMatch(render(a.id),/先问的答案/);
  const x=submit('重复'),y=submit('重复');
  await finish(y,'相同问题的新答案');await finish(x);
  assert.match(render(a.id),/相同问题的新答案/);assert.deepEqual(errors,[]);
  const editing=submit('改写');input('新草稿');await finish(editing,'草稿前的答案');
  assert.match(render(a.id),/新草稿/);assert.doesNotMatch(render(a.id),/草稿前的答案/);
  const other=submit('甲的问题');visit(b.id);await finish(submit('乙的问题'),'乙的答案');
  await finish(other,'过时的甲');
  assert.match(render(b.id),/乙的答案/);assert.doesNotMatch(render(a.id),/过时的甲|乙的答案/);
  const left=submit('离开');owner={};await finish(left,'离开后的答案');
  assert.doesNotMatch(render(b.id),/离开后的答案/);
});

test('F-59 最大回复长度下无新增提示，原有型号信息仍忽略过期响应',async()=>{
  const pending=[],errors=[],name={value:'旧型号'},source={id:'demo',name:'测试'};
  const nodes=new Map([['[name="model"]',name],['[name="timeoutSeconds"]',{}],['#model-capacity-status',{}]]);
  const root={isConnected:true,classList:{add(){}},querySelector:q=>nodes.get(q),querySelectorAll:()=>[]};
  const document={querySelector:q=>q==='#overlay > .page-editor'?root:null};
  const model={sourceId:source.id,kind:'chat',model:name.value,capabilities:['text']};
  let html;
  const window={Pipi:{getState:()=>({revision:1}),esc:String,toast:x=>errors.push(x),
    openPage(_title,body){html=body;},api(route,body){
      if(route==='/api/engine/config')return Promise.resolve({ai:{sources:[source]}});
      const p=Promise.withResolvers();pending.push({route,name:body.model,...p});return p.promise;
    }}};
  const context=vm.createContext({window,document});
  require('./fixtures/picker-runtime.cjs').install(context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8'),context);
  await window.PipiEngine.refreshConfig();
  window.PipiEngine.editModel(undefined,{draftModel:model});
  assert.match(html,/name="maxTokens"[\s\S]*name="timeoutSeconds"/);
  assert.doesNotMatch(html,/data-reply-budget/);
  name.value='新型号';const changed=name.onchange();
  assert.deepEqual(pending.map(p=>[p.route,p.name]),['旧型号','新型号'].map(n=>['/api/engine/models/metadata',n]));
  pending[1].resolve({timeoutSeconds:55});await changed;
  pending[0].resolve({timeoutSeconds:12});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes.get('[name="timeoutSeconds"]').placeholder,'默认 55 秒');
  window.PipiEngine.editModel(undefined,{draftModel:{...model,kind:'image'}});
  assert.match(html,/name="imageProtocol"/);
  assert.doesNotMatch(html,/data-reply-budget/);
  pending[2].resolve({});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pending.length,3);assert.deepEqual(errors,[]);
});

test('C3 隔离浏览器实测回忆乱序、旧连拍提示、简洁分段设置与重启回读',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:65000
},async t=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE),{createApp}=require('../server.cjs');
  const {readState}=require('./fixtures/stored-state.cjs'),password=require('node:crypto').randomUUID();
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-c3-')),state=fixture(),[a,b]=state.roles;
  state.settings.modules.selfie={maxGroupCount:1.9};
  state.settings.modules.segments={splitMode:'words',splitWords:'。',cleanupPattern:'，。',noSplitAbove:5};
  let browser,app,page,ctx,release;
  const errors=[];
  t.after(async()=>{
    release?.();
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dataDir),/^pipi-c3-\w{6}$/);
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  async function start(setup){
    app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],...(setup?{initialState:()=>state}:{})});
    await app.listen();
    const baseURL='http://127.0.0.1:'+app.server.address().port;
    ctx=await browser.newContext({baseURL,viewport:{width:320,height:690},reducedMotion:'reduce',serviceWorkers:'block'});
    const headers={Origin:baseURL};
    const request=(url,data)=>ctx.request.post(url,{headers,data});
    const auth=await request(setup?'/api/setup':'/api/login',{password});
    assert.equal(auth.status(),200);
    headers['X-CSRF-Token']=(await auth.json()).csrfToken;
    if(setup){
      for(const maxGroupCount of [1.9,0,5,'',null]){
        assert.equal((await request('/api/engine/modules',{id:'selfie',values:{maxGroupCount}})).status(),400);
      }
      assert.equal((await request('/api/engine/memory',{roleId:a.id,action:'add',content:'最喜欢的饮料是桂花乌龙茶'})).status(),200);
    }
    page=await ctx.newPage();page.setDefaultTimeout(6500);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('/');await page.locator('#view[data-route=chats]').waitFor();
  }
  const at=q=>page.locator('#view '+q);
  const show=(name,id)=>page.evaluate(([name,id])=>Pipi.showView(name,id),[name,id]);
  async function settings(id){
    await show('engine-module',id);
    await at('form[data-module="'+id+'"] details summary').click();
    assert.equal(await at('.fn-module-form').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  }
  async function save(){
    const saved=page.waitForResponse(r=>r.url().endsWith('/api/engine/modules'));
    const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/engine/config'));
    await at('form [type=submit]').click();
    assert.equal((await saved).status(),200);assert.equal((await refreshed).status(),200);
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  await start(true);
  await settings('selfie');
  assert.match(await at('[data-old-photo-cap]').innerText(),/1\.9 张，实际最多拍 1 张/);
  const cap=at('[name=maxGroupCount]');
  assert.equal(await cap.inputValue(),'1');
  for(const value of ['1.9','','0','5']){
    await cap.fill(value);
    assert.equal(await cap.evaluate(input=>input.checkValidity()),false);
  }
  assert.equal(readState(app.db).settings.modules.selfie.maxGroupCount,1.9);
  await cap.fill('3');await save();
  assert.equal(plan(readState(app.db)),3);
  await settings('segments');
  const removed='[data-cleanup-preview], [name=wordsRespectLimit], [name=cleanupScope], [data-setting=cleanupScope]';
  assert.equal(await at(removed).count(),0);
  const rule=at('[name=cleanupPattern]');
  assert.equal(await rule.inputValue(),'，。');
  await rule.fill('[，。]');
  assert.equal(readState(app.db).settings.modules.segments.cleanupPattern,'，。');
  if(process.env.PIPI_C3_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_C3_SHOTS,'segments.png')});
  await save();
  await show('engine-module','actions');
  const actions=at('form[data-module=actions]');
  await actions.waitFor();
  assert.match(await actions.innerText(),/自己发朋友圈，或给你点赞和评论/);
  assert.match(await actions.innerText(),/使用屁屁机内的虚拟零钱互动/);
  assert.doesNotMatch(await actions.innerText(),/好友配置里单独设置/);
  await show('memories',a.id);await at('[data-mem-tab=recall]').click();
  const submit=async q=>{
    await at('#lm-recall-form [name=query]').fill(q);
    await at('#lm-recall-form button').click();
  };
  async function delayRecall(){
    const ready=Promise.withResolvers(),gate=Promise.withResolvers();
    release=gate.resolve;
    await page.route('**/api/engine/memory',async route=>{
      ready.resolve();await gate.promise;
      await route.fulfill({json:{cards:[{content:'旧结果'}]}});
    },{times:1});
    await submit('慢问题');await ready.promise;
    return async()=>{
      const late=page.waitForResponse(r=>r.url().endsWith('/api/engine/memory'));
      release();await (await late).finished();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.doesNotMatch(await at('[data-recall-results]').innerText(),/旧结果/);
    };
  }
  const finishFirst=await delayRecall();
  await submit('桂花乌龙茶');
  await at('[data-recall-results]').filter({hasText:'最喜欢的饮料'}).waitFor();
  await finishFirst();
  assert.equal(await at('#lm-recall-form [name=query]').inputValue(),'桂花乌龙茶');
  const afterBack=await delayRecall();
  await show('memories',b.id);
  assert.equal(await at('#lm-recall-form [name=query]').inputValue(),'');
  assert.equal(await at('[data-recall-results]').innerText(),'');
  await at('[data-action=back]').click();
  await at('.title-centered').filter({hasText:a.name}).waitFor();
  assert.equal(await at('#lm-recall-form [name=query]').inputValue(),'慢问题');
  await afterBack();
  await show('role-config',a.id);
  await at('[data-life-field=name]').waitFor();
  await at('[data-life-category=memory]').click();
  const hidden=await delayRecall();
  await at('[data-life-category=basic]').click();
  await hidden();
  await at('[data-life-category=memory]').click();
  assert.equal(await at('[data-recall-results]').innerText(),'');
  await ctx.close();await app.close();app=null;
  await start(false);
  const persisted=readState(app.db);
  assert.equal(plan(persisted),3);
  assert.deepEqual(D.split('（挥手）到啦，等我。马上来。',R.values(persisted,'segments')),['（挥手）到啦等我','马上来']);
  await settings('segments');
  assert.equal(await at(removed).count(),0);
  assert.equal(await at('[name=cleanupPattern]').inputValue(),'[，。]');
  assert.equal(await at('[name=splitMode]').inputValue(),'words');
  await settings('selfie');
  assert.equal(await at('[name=maxGroupCount]').inputValue(),'3');
  assert.equal(await at('[data-old-photo-cap]').count(),0);
  assert.deepEqual(errors,[]);
});
