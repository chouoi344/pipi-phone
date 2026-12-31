// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const baseUrl='https://example.invalid/v1';
const kinds=['chat','tts','image','stt','embedding','rerank'];
const sourceId=kind=>kind==='chat'?'alpha':'alpha-'+kind;
const expectedTemplates={
  chat:['compatible','deepseek','openai','gemini','gemini-native','qwen','silicon','ark','glm','moonshot','minimax','ollama'],
  image:['compatible','openai','gemini-native','wanx'],tts:['compatible','minimax','breezeblue','elevenlabs'],
  stt:['compatible','qwen','silicon','mimo'],embedding:['compatible','silicon'],rerank:['compatible','silicon']
};
async function checkMiMo(page){
  const mark=page.locator('#overlay [data-template=mimo] .source-mark');
  assert.equal(await mark.innerText(),'MiMo');
  const inset=await mark.evaluate(async el=>{
    await document.fonts.ready;
    const range=document.createRange();range.selectNodeContents(el);
    const text=range.getBoundingClientRect(),box=el.getBoundingClientRect();
    return [text.left-box.left,box.right-text.right];
  });
  const skin=await page.locator('html').getAttribute('data-skin');
  console.log(skin,'MiMo horizontal insets',inset);
  assert.ok(Math.min(...inset)>=2&&Math.abs(inset[0]-inset[1])<1,'MiMo horizontal insets '+inset);
}
function seed(){
  const state=S.initial();
  for(const m of require('../lib/engine/registry.cjs').modules)
    if(m.settings.some(item=>item.key==='enabled'))state.settings.modules[m.id]={enabled:false};
  const ai=Models.sanitize(state.settings.ai);
  for(const kind of kinds)ai.sources.push({id:sourceId(kind),name:'测试服务商',baseUrl,key:'mock-only',kind});
  ai.sources.push({id:'beta',name:'另一个渠道',baseUrl,key:'mock-only',kind:'chat'});
  for(const kind of kinds)ai.models.push({sourceId:sourceId(kind),id:kind,kind,model:kind==='chat'?'demo-pro':'test-'+kind,capabilities:kind==='chat'?['text','image']:[]});
  Object.assign(ai.assign,{...Object.fromEntries(kinds.map(kind=>[kind,kind])),chatSelections:['chat'],caption:'chat'});
  Models.save(state,ai);return state;
}
test('三种皮肤的发现、模型仓库、选择器和原地增删，模型列表使用本地替身',async t=>{
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'repo-check-')),errors=[],calls=[];
  let browser,app,page;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^repo-check-\w{6}$/);
        await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
        await assert.rejects(fs.access(dir),{code:'ENOENT'});
        console.log('Removed',dir);
      }
    }
  });
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'publicDirectory',async()=>({ok:false}));
  t.mock.method(require('../lib/providers.cjs'),'request',async(_,route,options)=>{
    calls.push([route,options.method]);assert.equal(route,'/models');assert.equal(options.method,'GET');
    return {data:Array.from({length:43},(_,i)=>({id:'demo-'+(i+1),supports_vision:true,context_length:32000}))};
  });
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:seed,mediaTimers:false,resetPassword:false,
    fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[baseUrl]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(3500);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const paidTest=url.pathname==='/api/engine/models/test'&&route.request().postDataJSON?.()?.testMode!=='list';
    if(url.origin!==origin||url.pathname==='/api/chat'||paidTest){
      errors.push('unexpected '+url.pathname);return route.abort();
    }
    return route.continue();
  });
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const loc=s=>page.locator(s),click=s=>loc(s).click(),view=s=>loc('#view '+s);
  const back=()=>click('#view .back-btn'),tab=key=>click('#view .bottom-tabs [data-nav="'+key+'"]');
  const screen=id=>loc('#view[data-route="'+id+'"]').waitFor();
  const shot=async name=>{
    if(process.env.PIPI_REPO_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_REPO_SHOTS,name+'.png'),animations:'disabled'});
  };
  const noSheet=()=>page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);
  const escape=async()=>{await page.keyboard.press('Escape');await noSheet();};
  const checkSheet=async(title,submit)=>{
    const sheet=loc('#overlay > .model-sheet');
    await sheet.waitFor();
    assert.equal(await sheet.locator('h3').first().innerText(),title);
    assert.equal(await sheet.locator('.modal-close:visible').count(),0);
    assert.equal(await sheet.locator('.modal-submit:visible').count(),Number(submit));
    assert.ok(await sheet.evaluate(el=>{
      const rect=el.getBoundingClientRect(),frame=document.querySelector('.phone-shell').getBoundingClientRect();
      return rect.left>=frame.left-1&&rect.right<=frame.right+1&&rect.bottom<=frame.bottom+1&&rect.top>=frame.top-1;
    }),title);
  };
  try{
    await page.goto(origin);await screen('chats');
    assert.deepEqual(await page.evaluate(()=>{
      const baseUrl='https://example.invalid/api/paas/v4';
      const sources=[{id:'src',baseUrl,keySet:true,kind:'chat'},{id:'img',baseUrl,keySet:true,kind:'image'}];
      const models=['acme/deepseek-chat-v3','vendor/claude-sonnet','gpt-image-1','whisper-1','flux-1','qwen-image'].map(model=>({id:model,sourceId:'src',model,kind:'chat',capabilities:['text']}));
      models.push({...models[0],id:'wrong-source',sourceId:'img'},{...models[1],id:'wrong-kind',kind:'image'});
      return [PipiModelProtocols.preview({baseUrl}).url,Object.isFrozen(PipiModelProtocols.templates),
        ...PipiModels.availableModels({sources,models},'chat').map(m=>m.id)];
    }),['https://example.invalid/api/paas/v4/chat/completions',true,'acme/deepseek-chat-v3','vendor/claude-sonnet']);
    for(const [skin,width,height] of [['classic',320,640],['moon',390,844],['waterdrop',1280,900]]){
      await page.setViewportSize({width,height});
      await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
      for(const name of ['me','discover','chats','contacts','me','chats','discover','contacts','chats','me','contacts','discover']){
        await tab(name);await screen(name);
        assert.equal(await view('.bottom-tabs .tab:visible').count(),4);
        assert.ok(await view('.bottom-tabs').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1));
        if(name==='me')assert.equal(await view('[data-action=role-personas]').count(),1);
        if(name==='discover')assert.equal(await view('[data-action=role-personas]').count(),0);
      }
      assert.deepEqual(await view('.discover .section').evaluateAll(groups=>groups.map(g=>[...g.querySelectorAll('.cell-title')].map(el=>el.textContent))),
        [['朋友圈'],['世界书','陪伴功能'],['模型仓库','模型配置','用量与日志']]);
      await shot(skin+'-discover');
      await click('#view [data-action=providers]');await screen('providers');
      const tabs=view('[data-model-category]');await tabs.first().waitFor();
      assert.deepEqual(await tabs.evaluateAll(list=>list.map(el=>el.dataset.modelCategory)),kinds);
      assert.ok(await tabs.evaluateAll(list=>new Set(list.map(el=>el.offsetTop)).size===2&&list.every(el=>el.scrollWidth<=el.clientWidth+1&&el.offsetHeight>=44)));
      assert.equal(await view('.header-actions button').count(),0);
      assert.equal(await view('.repo-pool button:not([data-pool-test])').count(),0);
      await shot(skin+'-repo');
      await click('#view #model-relay');await checkSheet('屁屁自己的站',true);
      assert.equal(await loc('#overlay [type=password]').count(),4);assert.match(await loc('#overlay').innerText(),/语音转文字 · 嵌入 · 重排序/);
      await shot(skin+'-station');await escape();
      for(const kind of kinds){
        await click('#view [data-model-category="'+kind+'"]');
        assert.equal(await view('[data-model-category="'+kind+'"] .repo-badge').innerText(),'1');
        assert.equal(await view('[data-pool-test="'+kind+'"]').count(),1);
        await click('#view [data-provider-toggle='+sourceId(kind)+']');
        assert.equal(await view('[data-provider-kind]').count(),0);
        assert.equal(await view('[data-provider-toggle=alpha]').count(),Number(kind==='chat'));
        const row=view('[data-provider-form='+sourceId(kind)+'] .configured-model-item');
        assert.equal(await row.count(),1);
        assert.equal(await row.locator('[data-card-model-enabled],[data-card-model-edit],[data-card-model-remove],[data-card-model-test],[data-image-list-test]').count(),4);
        assert.equal(await row.locator('[data-main-chat],[data-card-model-use]').count(),0);
        assert.doesNotMatch(await row.innerText(),/保存后设为聊天主模型|设为使用/);
        await click('#view [data-provider-toggle='+sourceId(kind)+']');
        if(kind==='stt'){
          await click('#view [data-provider-add]');await checkSheet('添加渠道',false);
          await checkMiMo(page);await escape();
        }
      }
      await click('#view [data-provider-add]');await checkSheet('添加渠道',false);
      assert.deepEqual(await loc('#overlay [data-template]').evaluateAll(items=>items.map(el=>el.dataset.template)),expectedTemplates.rerank);
      await loc('#model-provider-search').fill('硅基');assert.equal(await loc('#overlay [data-template]:visible').count(),1);
      await escape();await click('#view [data-model-category=chat]');
      await click('#view [data-provider-add]');await checkSheet('添加渠道',false);await shot(skin+'-templates');
      await loc('#overlay').click({position:{x:160,y:32}});await noSheet();
      await click('#view [data-provider-toggle=beta]');await click('#view [data-provider-toggle=alpha]');
      assert.equal(await view('[data-provider-form]').count(),1);
      assert.equal(await view('[data-provider-form=alpha] input[name=key]').inputValue(),'');
      await view('[data-provider-form=alpha]').evaluate(el=>el.scrollIntoView());await shot(skin+'-expanded');
      await click('#view [data-provider-manual]');await checkSheet('自定义模型',true);await escape();
      await click('#view [data-card-model-edit=chat]');await checkSheet('模型参数',true);await shot(skin+'-edit');
      await loc('#overlay [name=model]').focus();
      await page.setViewportSize({width,height:420});
      await page.evaluate(()=>document.documentElement.dataset.pipiSoftKeyboard='true');
      await checkSheet('模型参数',true);await shot(skin+'-keyboard');
      await page.evaluate(()=>delete document.documentElement.dataset.pipiSoftKeyboard);
      await page.setViewportSize({width,height});await escape();
      await click('#view [data-provider-menu=alpha]');await loc('#overlay .model-menu').waitFor();
      assert.equal(await loc('#overlay .sheet-actions [data-close]').count(),0);await shot(skin+'-menu');await escape();
      await back();await screen('discover');
      await click('#view [data-action=engine-home]');await screen('engine-home');await view('[data-model-pref=chat]').waitFor();
      assert.deepEqual(await view('.mh-group-label').allTextContents(),['默认模型','记忆与检索','对话策略']);
      assert.equal(await view('[data-model-pref=chat] .mh-row-val').innerText(),'demo-pro');
      assert.equal(await view('[data-engine-action=models],[data-model-open-providers],.header-actions button').count(),0);
      await shot(skin+'-config');await click('#view [data-model-pref=chat]');await checkSheet('聊天主模型',false);
      await shot(skin+'-choice');await escape();
      for(const kind of kinds)assert.equal(await view('[data-model-pref="'+kind+'"]').count(),1);
      const choose=async(kind,value)=>{
        await click('#view [data-model-pref="'+kind+'"]');await click('#overlay [name=preference-model][value="'+value+'"]');
        await noSheet();await page.waitForFunction(([k,v])=>Pipi.getState().settings.ai.assign[k]===v,[kind,value]);
      };
      await choose('chat','');await choose('chat','chat');
      const openVoice=async()=>{
        await back();await screen('discover');await click('#view [data-action=engine-functions]');
        await click('#view [data-engine-action=module][data-module=voice]');await view('#voice-model-hint').waitFor();
        assert.match(await loc('#view').innerText(),/开启后，可在好友的「好友配置 → 发语音」中启用，语音音色自动使用人设卡里的配置。/);
        assert.doesNotMatch(await loc('#view').innerText(),/选择语音合成模型|选择喜欢的音色|2\. 语音模型/);
        assert.equal(await view('[data-model-pref=voice-model]').count(),0);
      };
      const exitVoice=async()=>{await back();await screen('engine-functions');await back();await screen('discover');};
      const toggle=view('.pt-voice-form [name=enabled]');
      await choose('tts','');await openVoice();
      assert.ok(await toggle.isDisabled());
      assert.equal(await view('#voice-model-hint').innerText(),'请在「发现 → 模型配置 → 发语音模型」中选择语音模型。');
      await exitVoice();await click('#view [data-action=engine-home]');await choose('tts','tts');
      await page.evaluate(()=>sessionStorage.setItem('pipi.voice-settings-draft',JSON.stringify({tts:''})));
      await openVoice();assert.match(await view('#voice-model-hint').innerText(),/test-tts/);
      await shot(skin+'-voice');
      for(const enabled of [true,false]){
        await toggle.click();assert.equal(await toggle.isChecked(),enabled);
        const response=page.waitForResponse(r=>r.url()===origin+'/api/engine/modules');
        await click('#view .pt-voice-form [type=submit]');
        const saved=await response;assert.equal(saved.status(),200);
        assert.deepEqual(saved.request().postDataJSON(),{id:'voice',values:{enabled}});
        await view('.pt-voice-form [type=submit]:enabled').waitFor();
        const state=await (await page.request.get(origin+'/api/state')).json();
        assert.equal(state.settings.ai.assign.tts,'tts');assert.equal(state.voiceAvailability.enabled,enabled);
      }
      await exitVoice();
    }
    // Keep the original offset inside the natural scroll range even when closed.
    await page.setViewportSize({width:390,height:420});
    await click('#view [data-action=providers]');await click('#view [data-provider-toggle=alpha]');
    const scroll=()=>view('.model-repo').evaluate(el=>el.scrollTop);
    async function stable(selector,done){
      const el=view(selector);await el.scrollIntoViewIfNeeded();
      const top=await scroll();assert.ok(top>0,selector);
      await el.evaluate(el=>el.click());if(done)await done();
      assert.equal(await scroll(),top,selector);
    }
    await view('.model-repo').evaluate(el=>{el.scrollTop=210;window.testContent=el;});
    await stable('[data-provider-toggle=alpha]');
    assert.equal(await view('[data-provider-form]').count(),0);
    await stable('[data-provider-toggle=alpha]');
    await page.setViewportSize({width:390,height:844});
    await stable('[data-provider-fetch]',()=>view('[data-provider-candidate]').first().waitFor());
    assert.equal(await view('[data-provider-candidate]').count(),20);
    await t.test('拉取 43 项并滚到列表末尾后，浏览器返回和点击收起都能看到渠道头',async()=>{
      const toggle=view('[data-provider-toggle=alpha]'),last=view('[data-provider-candidate]').last();
      for(const method of ['history','toggle','switch']){
        const target=method==='switch'?view('[data-provider-toggle=beta]'):toggle;
        assert.match(await view('[data-provider-status]').innerText(),/43/);
        await last.evaluate(button=>button.scrollIntoView({block:'center'}));
        const before=await scroll();
        assert.ok(before>2*844,method+' starts deep inside the list');
        if(method==='history')await page.goBack();
        else await target.evaluate(button=>button.click()); // Avoid Playwright scrolling to the header before the click.
        await view('[data-provider-form=alpha]').waitFor({state:'detached'});
        const result=await target.evaluate(async button=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const content=button.closest('.model-repo'),frame=content.getBoundingClientRect(),rect=button.getBoundingClientRect();
          const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
          return {top:content.scrollTop,tail:content.querySelector('[data-repo-tail]').offsetHeight,
            visible:rect.top>=frame.top-1&&rect.bottom<=frame.bottom+1&&button.contains(hit)};
        });
        assert.ok(result.visible&&result.tail===0,method+' '+JSON.stringify({before,...result}));
        await toggle.click();
      }
    });
    await stable('[data-model-page=available][data-page-step="1"]');
    await stable('[data-provider-candidate="demo-21"]',()=>view('.repo-pool [data-pool-test]').nth(1).waitFor());
    assert.equal(await view('.repo-pool [data-pool-test]').count(),2);
    const search=view('[data-provider-query]');await search.focus();
    const pos=await scroll();
    assert.ok(await search.evaluate(input=>{
      input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      input.value='模型';
      input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:input.value}));
      input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:input.value}));
      return input===document.activeElement&&input.selectionStart===2;
    }));
    assert.equal(await scroll(),pos);await search.fill('');
    await search.pressSequentially('demo-4');
    assert.equal(await scroll(),pos);assert.ok(await search.evaluate(el=>document.activeElement===el&&el.selectionStart===6));
    assert.equal(await view('[data-provider-candidate]').count(),5);
    await search.fill('');
    assert.equal(await view('.repo-pool [data-pool-test]').count(),2);
    await stable('[data-card-model-remove=chat]',async()=>{await click('#alert-confirm');await noSheet();});
    assert.equal(await view('.repo-pool [data-pool-test]').count(),1);
    assert.ok(await page.evaluate(()=>testContent===document.querySelector('#view .content')));
    await back();await screen('discover');
    assert.match(await view('[data-action=providers]').innerText(),/6 个已入库/);
    await click('#view [data-action=engine-home]');await view('[data-model-pref=chat]').waitFor();
    assert.equal(await view('[data-model-pref=chat] .mh-row-val').innerText(),'未选择');
    for(const kind of ['image','stt','tts','embedding','rerank']){
      for(const value of ['',kind]){
        await click('#view [data-model-pref="'+kind+'"]');await click('#overlay input[name=preference-model][value="'+value+'"]');
        await noSheet();await page.waitForFunction(([kind,value])=>Pipi.getState().settings.ai.assign[kind]===value,[kind,value]);
      }
    }
    await back();await screen('discover');await click('#view [data-action=providers]');
    await click('#view [data-model-category=image]');
    await click('#view [data-pool-test=image]');
    await checkSheet('连接测试',false);
    const listCheck=page.waitForResponse(response=>response.url()===origin+'/api/engine/models/test');
    await click('#overlay [data-test-run]');
    assert.equal((await listCheck).status(),200);
    const warning=loc('#overlay [data-test-result][data-tone="warning"]');
    await warning.waitFor();assert.match(await warning.innerText(),/目录可访问，但列表中未找到该型号.*真画 1 张测试/s);
    assert.doesNotMatch(await warning.innerText(),/测试通过/);
    await escape();
    for(const kind of ['image',...kinds.filter(k=>k!=='image')]){
      await click('#view [data-model-category='+kind+']');
      await click('#view [data-provider-toggle='+sourceId(kind)+']');await click('#view [data-provider-menu='+sourceId(kind)+']');
      await click('#overlay .model-menu [data-sheet="0"]');await click('#alert-confirm');
      await view('[data-provider-toggle='+sourceId(kind)+']').waitFor({state:'detached'});
      if(kind==='image')assert.equal(await view('[data-model-category=chat] .repo-badge').innerText(),'1');
    }
    assert.deepEqual(await view('.repo-badge').allTextContents(),kinds.map(()=>'0'));
    await back();await screen('discover');
    assert.match(await view('[data-action=providers]').innerText(),/0 个已入库/);
    await click('#view [data-action=engine-home]');
    await view('[data-model-pref=chat]').waitFor();
    assert.match(await view('.mh-footer-note').first().innerText(),/发现 → 模型仓库/);
    for(const kind of kinds)assert.equal(await view('[data-model-pref="'+kind+'"] .mh-row-val').innerText(),'未选择');
    assert.deepEqual(calls,[['/models','GET'],['/models','GET']]);assert.deepEqual(errors,[]);
  }catch(error){
    await shot('failure');console.log(errors,(await loc('#view').innerText()).slice(0,290));throw error;
  }
});
// Keep all provider traffic inside the fixture. Inspect durable state separately from UI feedback.
async function isolated(t,{width=390,height=844,deviceScaleFactor=1,initialState=seed,stationProbeRequest,writeDelay=55,directory}={}){
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'repo-immediate-')),errors=[],calls=[],writes=[],tests=[];
  let app,browser,active=0,maxActive=0;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^repo-immediate-\w{6}$/);
        await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
        await assert.rejects(fs.access(dir),{code:'ENOENT'});
        console.log('Removed',dir);
      }
    }
  });
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'publicDirectory',async()=>({ok:false}));
  t.mock.method(require('../lib/providers.cjs'),'request',async(config,route)=>{
    assert.equal(route,'/models');calls.push([config.baseUrl,config.key]);
    return {data:directory||Array.from({length:8},(_,i)=>({id:'new-'+i,supports_vision:true}))};
  });
  t.mock.method(require('../lib/engine/model-test.cjs'),'testConnection',async(state,id)=>{
    assert.ok(state.settings.ai.models.some(model=>model.id===id));tests.push(id);return {};
  });
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState,mediaTimers:false,resetPassword:false,
    stationProbeRequest,providerUrlAllowlist:[baseUrl,baseUrl+'/other',require('../lib/engine/builtin-source.cjs').BASE_URL]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor,isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addInitScript(()=>{if(location.protocol==='http:')localStorage.setItem('pipi.first-use-notice.seen','1');});
  context.on('page',page=>{
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  });
  let rejectNext=false;
  await context.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin||url.pathname==='/api/chat'){errors.push('unexpected '+url.pathname);return r.abort();}
    if(url.pathname!=='/api/engine/models/card')return r.continue();
    writes.push(r.request().postDataJSON());maxActive=Math.max(maxActive,++active);
    try{
      await new Promise(resolve=>setTimeout(resolve,writeDelay));
      if(rejectNext){rejectNext=false;return await r.fulfill({status:422,json:{error:'模拟保存失败'}});}
      const response=await r.fetch();
      await r.fulfill({response});
    }finally{active--;}
  });
  assert.equal((await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'验收',password:'Isolated-Repo-2026'}})).status(),200);
  context.setDefaultTimeout(4800);
  const page=await context.newPage();
  const stored=()=>JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json).settings.ai;
  const source=()=>stored().sources.find(item=>item.id==='alpha');
  const open=async(p=page)=>{
    await p.goto(origin);await p.waitForFunction(()=>Boolean(window.Pipi?.getState()));
    await p.evaluate(()=>PipiEngine.openSettings('providers'));
    await p.locator('#view [data-provider-add]').waitFor();
  };
  await open();
  return {page,open,context,origin,stored,source,errors,calls,writes,tests,reject:()=>{rejectNext=true;},max:()=>maxActive};
}
for(const skin of ['classic','moon','waterdrop'])for(const [width,height] of [[360,800],[390,844]]){
  test('即时保存 '+skin+' '+width+'×'+height,async t=>{
    const {page,stored,source,errors,calls,writes,tests,max}=await isolated(t,{width,height});
    const view=s=>page.locator('#view '+s),form=view('[data-provider-form=alpha]'),toggle=view('[data-provider-toggle=alpha]');
    const badge=view('[data-model-category=chat] .repo-badge'),pool=view('.repo-pool [data-pool-test]');
    const ready=()=>page.waitForFunction(()=>!PipiModels.hasUnsavedDraft());
    await page.evaluate(s=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(s);Pipi.refresh();},skin);
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    for(const kind of kinds){
      const form=view('[data-provider-form='+sourceId(kind)+']'),toggle=view('[data-provider-toggle='+sourceId(kind)+']');
      await view('[data-model-category='+kind+']').tap();await toggle.tap();
      await form.waitFor();
      assert.ok(await form.evaluate(el=>{
        const footer=el.querySelector('.inline-provider-save'),models=el.querySelector('.inline-provider-models');
        return !el.querySelector('[type=submit]')&&footer.hidden&&!footer.getClientRects().length&&
          Math.abs(models.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom)<2;
      }),kind+' bottom');
      assert.doesNotMatch(await view('.model-repo').innerText(),/待保存/);
      if(process.env.PIPI_REPO_SHOTS&&kind==='chat'){
        await form.evaluate(el=>{el.scrollIntoView({block:'end'});el.closest('.model-repo').scrollTop+=80;});
        await page.screenshot({path:path.join(process.env.PIPI_REPO_SHOTS,skin+'-'+width+'.png')});
      }
      await toggle.tap();
    }
    await view('[data-model-category=chat]').tap();await toggle.tap();
    const key=form.locator('[name=key]'),name=form.locator('[name=name]');
    await name.fill('更名');await name.blur();await ready();assert.equal(source().name,'更名');
    await key.fill('fresh-key');await form.locator('[data-provider-fetch]').tap();
    await form.locator('[data-provider-candidate]').first().waitFor();
    assert.deepEqual(calls,[[baseUrl,'fresh-key']]);assert.equal(source().key,'fresh-key');
    await key.fill('next-key');
    await form.locator('[data-provider-candidate="new-0"]').tap();
    await pool.nth(1).waitFor();
    assert.equal(source().key,'next-key');
    assert.deepEqual(writes.slice(-2).map(w=>w.updates.length),[0,1]);
    await pool.nth(1).tap();
    await page.locator('#overlay [data-test-run]').tap();
    await page.locator('#overlay [data-test-result][data-tone="ok"]').waitFor();
    assert.equal(tests.length,1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);
    await form.locator('[data-provider-candidate]').first().scrollIntoViewIfNeeded();
    const top=await view('.model-repo').evaluate(el=>{
      const top=el.scrollTop;
      [...el.querySelectorAll('[data-provider-candidate]')].slice(0,5).forEach(b=>b.click());
      return top;
    });
    assert.ok(top>0);await pool.nth(6).waitFor();assert.equal(await badge.innerText(),'7');
    assert.equal(await view('.model-repo').evaluate(el=>el.scrollTop),top);
    assert.deepEqual(stored().models.filter(m=>m.model.startsWith('new-')).map(m=>m.model),Array.from({length:6},(_,i)=>'new-'+i));
    const row=form.locator('.configured-model-item').filter({hasText:'new-0'});
    const sw=row.locator('[role=switch]');
    await sw.evaluate(b=>{b.click();b.click();b.click();});
    await page.waitForFunction(n=>Pipi.getState().settings.ai.models.find(m=>m.model==='new-0').enabled===false&&document.querySelector('.repo-badge').textContent===n,'6');
    await form.locator('[data-provider-manual]').tap();
    const sheet=page.locator('#overlay .provider-model-sheet'),submit=sheet.locator('.modal-submit');
    await sheet.locator('[name=model]').fill('my-custom');await submit.tap();await sheet.waitFor({state:'hidden'});
    const custom=form.locator('.configured-model-item').filter({hasText:'my-custom'});
    await custom.locator('[data-card-model-edit]').tap();
    await sheet.locator('summary').tap();await sheet.locator('[name=temperature]').fill('0.4');
    await submit.tap();await sheet.waitFor({state:'hidden'});
    await form.locator('.configured-model-item').filter({hasText:'new-1'}).locator('[data-card-model-remove]').tap();
    assert.match(await page.locator('#alert-description').innerText(),/立即移除/);
    await page.locator('#alert-confirm').tap();await page.locator('#alert-confirm').waitFor({state:'hidden'});
    assert.equal(max(),1);assert.equal(writes.length,15);
    await page.reload();await custom.waitFor();
    const saved=await page.evaluate(async()=> (await Pipi.api('/api/engine/config')).ai.models);
    assert.equal(saved.find(m=>m.model==='my-custom').temperature,.4);
    assert.equal(saved.find(m=>m.model==='new-0').enabled,false);assert.ok(!saved.some(m=>m.model==='new-1'));

    await sw.tap();await row.locator('[aria-checked=true]').waitFor();
    assert.equal(stored().models.find(m=>m.model==='new-0').enabled,true);
    await key.fill('return-key');await view('.back-btn').tap();await page.locator('#view:not([data-route=providers])').waitFor();
    assert.equal(source().key,'return-key');assert.deepEqual(errors,[]);
  });
}

for(const failFirst of [false,true])test('同窗口停用未返回就确认移除，停用'+(failFirst?'失败':'成功'),async t=>{
  const {page,writes,stored,errors,max,reject}=await isolated(t,{writeDelay:180});
  await page.locator('#view [data-provider-toggle=alpha]').tap();
  const card=page.locator('#view [data-provider-form=alpha]'),responses=[];
  page.on('response',res=>{if(res.url().endsWith('/api/engine/models/card'))responses.push(res);});
  if(failFirst)reject();
  const started=page.waitForRequest(req=>req.url().endsWith('/api/engine/models/card'));
  await card.locator('[data-card-model-enabled=chat]').tap();
  await started;
  await card.locator('[data-card-model-remove=chat]').evaluate(button=>{
    button.click();document.querySelector('#alert-confirm').click();
  });
  assert.equal(responses.length,0,'必须在停用请求返回之前确认移除');
  const last=await page.waitForResponse(res=>res.url().endsWith('/api/engine/models/card')&&res.request().postDataJSON().updates[0][1]===null);
  assert.equal(last.status(),200,(await last.json()).code);
  await page.locator('#alert-confirm').waitFor({state:'detached'});
  assert.deepEqual(responses.map(res=>res.status()),[failFirst?422:200,200]);
  assert.equal(max(),1);
  assert.deepEqual(writes[1].expectedModels,failFirst?writes[0].expectedModels:writes[0].updates);
  assert.ok(!stored().models.some(model=>model.id==='chat'));
  assert.equal(await card.locator('[data-card-model-remove=chat]').count(),0);
  assert.equal(await card.locator('[data-provider-error]:visible,.inline-provider-save:visible').count(),0);
  assert.deepEqual(errors.filter(e=>!failFirst||!/^Failed to load resource: .*422/.test(e)),[]);
});
test('同窗口新模型连续切换，停用后立即打开参数不会用旧状态覆盖',async t=>{
  const {page,writes,stored,errors,max}=await isolated(t,{writeDelay:180});
  await page.locator('#view [data-provider-toggle=alpha]').tap();
  const card=page.locator('#view [data-provider-form=alpha]');
  await card.locator('[data-provider-fetch]').tap();
  await card.locator('[data-provider-candidate="new-0"]').tap();
  const row=card.locator('.configured-model-item').filter({hasText:'new-0'});
  await row.evaluate(el=>{
    const toggle=el.querySelector('[data-card-model-enabled]');
    toggle.click();toggle.click();toggle.click();el.querySelector('[data-card-model-edit]').click();
  });
  const sheet=page.locator('#overlay .provider-model-sheet');
  await sheet.locator('[name=maxContextTokens]').fill('35000');
  await sheet.locator('.modal-submit').tap();await sheet.waitFor({state:'hidden'});
  assert.deepEqual(writes.slice(1).map(w=>w.expectedModels[0][1].enabled),[true,false,true,false]);
  const model=stored().models.find(item=>item.model==='new-0');
  assert.equal(model.enabled,false);assert.equal(model.maxContextTokens,35000);
  assert.equal(max(),1);assert.deepEqual(errors,[]);
});
test('跨窗口改模型，另一行写入返回的最新配置不能替排队的移除确认覆盖',async t=>{
  const {page,open,context,writes,stored,errors}=await isolated(t,{writeDelay:180});
  const second=await context.newPage();await open(second);
  for(const p of [page,second])await p.locator('#view [data-provider-toggle=alpha]').tap();
  const card=page.locator('#view [data-provider-form=alpha]');
  await card.locator('[data-provider-fetch]').tap();
  await card.locator('[data-provider-candidate="new-0"]').waitFor();
  await second.locator('#view [data-card-model-enabled=chat]').tap();
  await second.locator('#view [data-card-model-enabled=chat][aria-checked=false]').waitFor();
  const conflict=page.waitForResponse(res=>res.url().endsWith('/api/engine/models/card')&&res.status()===409);
  await card.evaluate(el=>{
    el.querySelector('[data-provider-candidate="new-0"]').click();
    el.querySelector('[data-card-model-remove=chat]').click();
    document.querySelector('#alert-confirm').click();
  });
  assert.equal((await (await conflict).json()).code,'PROVIDER_CONFIG_CHANGED');
  await page.locator('#overlay .modal-error').filter({hasText:'模型已在其他页面变更'}).waitFor();
  assert.equal(writes.length,3);
  assert.equal(writes[2].expectedModels[0][1].enabled,true);
  assert.equal(stored().models.find(model=>model.id==='chat').enabled,false);
  assert.ok(stored().models.some(model=>model.model==='new-0'));
  assert.deepEqual(errors.filter(e=>!/^Failed to load resource: .*409/.test(e)),[]);
});
test('地址保护、清除密钥、两窗口冲突、未完成渠道、保存失败与恢复',async t=>{
  const {page,open,context,source,stored,writes,calls,errors,tests,reject}=await isolated(t);
  const view=s=>page.locator('#view '+s),form=view('[data-provider-form=alpha]'),toggle=view('[data-provider-toggle=alpha]');
  const key=form.locator('[name=key]'),url=form.locator('[name=baseUrl]'),advanced=form.locator('summary');
  const done=()=>page.waitForFunction(()=>!PipiModels.hasUnsavedDraft());
  await toggle.tap();
  await url.fill(baseUrl+'/other');await url.blur();
  assert.equal(await key.getAttribute('placeholder'),'请填入新地址的 API Key');
  await form.locator('[data-provider-fetch]').tap();await form.locator('[data-card-model-test]').tap();
  await view('[data-pool-test=chat]').tap();
  assert.match(await form.locator('[data-provider-key-note]').innerText(),/接口地址已修改.*勾选清除原密钥/);
  assert.deepEqual([writes,tests,calls],[[],[],[]]);assert.equal(source().baseUrl,baseUrl);
  await key.fill('new-destination');await form.locator('[data-provider-fetch]').tap();
  await form.locator('[data-provider-candidate]').first().waitFor();
  assert.deepEqual(calls,[[baseUrl+'/other','new-destination']]);
  await url.fill(baseUrl);await advanced.tap();await form.locator('[name=clearKey]').check();
  await done();assert.equal(source().key,'');assert.equal(source().baseUrl,baseUrl);
  await key.fill('before-collapse');await toggle.tap();await form.waitFor({state:'hidden'});assert.equal(source().key,'before-collapse');
  await toggle.tap();await key.fill('before-switch');await view('[data-model-category=tts]').tap();
  await form.waitFor({state:'hidden'});assert.equal(source().key,'before-switch');
  await view('[data-model-category=chat]').tap();await toggle.tap();
  const second=await context.newPage();await open(second);
  await second.locator('#view [data-provider-toggle=alpha]').tap();
  const other=second.locator('#view [data-provider-form=alpha] [name=key]');
  await other.fill('second-window');await other.blur();await second.waitForFunction(()=>!PipiModels.hasUnsavedDraft());
  assert.equal(source().key,'second-window');
  const conflict=page.waitForResponse(res=>res.url().endsWith('/api/engine/models/card')&&res.status()===409);
  await key.fill('first-window');await key.blur();
  assert.equal((await (await conflict).json()).code,'PROVIDER_KEY_CHANGED');
  const overwrite=page.locator('#overlay [data-sheet]').filter({hasText:'确认使用本次密钥'});
  await overwrite.waitFor();assert.equal(source().key,'second-window');
  assert.ok(await form.locator('.inline-provider-save').isVisible());
  await overwrite.tap();await done();assert.equal(source().key,'first-window');
  assert.equal(await form.locator('.inline-provider-save').isVisible(),false);
  await second.close();
  await form.locator('[data-provider-fetch]').tap();
  const add=form.locator('[data-provider-candidate]').first();
  reject();await add.tap();await form.locator('[data-provider-error]').filter({hasText:'模拟保存失败'}).waitFor();
  assert.equal(await view('[data-pool-test]').count(),1);assert.equal(stored().models.length,6);assert.ok(await add.isEnabled());
  await add.tap();await view('[data-pool-test]').nth(1).waitFor();
  for(const action of ['[data-provider-manual]','[data-card-model-edit=chat]']){
    await form.locator(action).tap();
    const sheet=page.locator('#overlay .provider-model-sheet'),name=sheet.locator('[name=model]');
    await name.fill('preserved-'+action.length);reject();await sheet.locator('.modal-submit').tap();
    await sheet.locator('.modal-error').filter({hasText:'模拟保存失败'}).waitFor();
    assert.equal(await name.inputValue(),'preserved-'+action.length);assert.equal(stored().models.length,7);
    await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
  }
  const before=writes.length;
  await view('[data-provider-add]').tap();await page.locator('#overlay [data-template=compatible]').tap();
  await view('[data-provider-form] [name=protocol] + .pipi-picker-trigger').tap();
  await page.locator('[data-picker-option]').filter({hasText:'Anthropic 原生 (Claude)'}).tap();
  assert.equal(await view('[data-provider-form] [name=protocol]').inputValue(),'anthropic-native');
  await view('[data-provider-form] [name=name]').fill('半成品');
  await view('[data-provider-form] [name=name]').blur();
  assert.equal(await view('[data-provider-error]:visible').count(),0);
  await view('.back-btn').tap();await page.locator('#alert-confirm').waitFor();assert.equal(writes.length,before);
  assert.deepEqual(errors.filter(e=>!/^Failed to load resource: .*\b(409|422)\b/.test(e)),[]);
});
for(const fromChat of [true,false])test('全分组一键 · '+(fromChat?'完成后只返回原好友，不发送两位好友的草稿':'直接打开仓库时完成后留在仓库'),async t=>{
  const recommended=require('../lib/engine/builtin-source.cjs').RECOMMENDED_CHAT_MODEL;
  const {page,stored,errors}=await isolated(t,{initialState:()=>{
    const state=S.initial();
    for(const name of ['好友甲','好友乙'])S.apply(state,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false});
    return state;
  },stationProbeRequest:async(config,route,options)=>{
    assert.equal(route,'/models');assert.equal(options.method,'GET');
    if(config.key==='fixture-invalid')throw Object.assign(Error('denied'),{upstreamStatus:403});
    return {data:[{id:config.id==='pipi'?recommended:'breeze-tts-2',context_length:65536}]};
  }});
  const writes=[],sends=[];
  page.on('request',req=>{
    const url=new URL(req.url());
    if(url.pathname==='/api/engine/models/station')writes.push(req.method());
    if(req.method()==='POST'&&/^\/api\/chat(?:\/send|\/retry|\/edit-retry)?$/.test(url.pathname))sends.push(url.pathname);
  });
  const view=page.locator('#view'),modal=page.locator('#overlay > .page-editor');
  const input=view.locator('#compose-text'),done=modal.locator('#relay-auto');
  const [a,b]=await page.evaluate(()=>Pipi.getState().roles.map(r=>r.id));
  const openChat=async id=>{
    await view.locator('[data-open-chat="'+id+'"]').tap();
    await page.locator('#view[data-route=chat][data-chat-role="'+id+'"]').waitFor();
    await input.waitFor();
  };
  const openRelay=async()=>{await view.locator('#model-relay').tap();await done.waitFor();};
  const confirm=async()=>{
    await done.filter({hasText:'完成'}).waitFor();
    assert.equal(await view.getAttribute('data-route'),'providers');
    assert.ok(await modal.locator('[data-relay-summary]').isVisible());
    const before=writes.length;
    await done.tap();
    await modal.waitFor({state:'detached'});
    await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(writes.length,before,'完成不再次提交模型配置');
  };
  if(fromChat){
    await view.locator('.back-btn').tap();
    await openChat(a);await input.fill('甲的草稿');
    await view.locator('.back-btn').tap();
    await openChat(b);await input.fill('乙的草稿');
    await view.locator('[data-action=configure-chat-model]').tap();
    await openRelay();
    await modal.locator('[name=pipi]').fill('fixture-invalid');await done.tap();
    await modal.locator('[data-relay-probe=pipi][data-status=error]').waitFor();
    assert.equal(await view.getAttribute('data-route'),'providers');
    await page.locator('#overlay').tap({position:{x:20,y:24}});
    await modal.waitFor({state:'detached'});
    assert.equal(await view.getAttribute('data-route'),'providers');
    await openRelay();
    await modal.locator('[name=pipi-voice]').fill('fixture-voice');await done.tap();
    await confirm();
    assert.equal(await view.getAttribute('data-route'),'providers');
    assert.ok(!stored().assign.chat);
  }
  await openRelay();
  await modal.locator('[name=pipi]').fill('fixture-valid');await done.tap();
  await confirm();
  const ai=stored();assert.equal(ai.models.find(m=>m.id===ai.assign.chat).model,recommended);
  if(fromChat){
    await page.locator('#view[data-route=chat][data-chat-role="'+b+'"]').waitFor();
    assert.equal(await input.innerText(),'乙的草稿');
    assert.equal(await view.locator('[data-action=configure-chat-model]').count(),0);
    if(process.env.PIPI_REPO_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_REPO_SHOTS,'station-chat-draft.png')});
    await view.locator('.back-btn').tap();await openChat(a);
    assert.equal(await input.innerText(),'甲的草稿');
  }else{
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await view.getAttribute('data-route'),'providers');
  }
  assert.deepEqual(sends,[]);
  assert.deepEqual(writes,fromChat?['POST','POST','POST']:['POST']);
  assert.deepEqual(errors.filter(e=>!/^Failed to load resource: .*422/.test(e)),[]);
});

test('本站验证警告不落盘，重新填写后自动选主并从仓库返回聊天',async t=>{
  const recommended=require('../lib/engine/builtin-source.cjs').RECOMMENDED_CHAT_MODEL;
  const {page,stored,errors}=await isolated(t,{initialState:()=>{
    const state=S.initial();S.apply(state,'role.save',{name:'隔离测试',outreachEnabled:false,momentsAutoEnabled:false});
    Models.configureStation(state,{pipi:'station-old'});return state;
  },stationProbeRequest:async config=>{
    if(config.key==='station-warn')throw Error('offline');
    return {data:[{id:recommended,context_length:65536}]};
  }});
  const view=s=>page.locator('#view '+s);
  await view('.back-btn').tap();await view('[data-open-chat]').first().tap();
  await view('[data-action=configure-chat-model]').tap();await view('[data-provider-toggle=pipi]').tap();
  const form=view('[data-provider-form=pipi]'),key=form.locator('[name=key]');
  await key.fill('station-warn');await key.blur();
  const warning=form.locator('[data-provider-error]');
  await warning.waitFor();
  assert.equal(await warning.innerText(),'对话模型分组 · 无法连接中转站，请检查网络或稍后重试');
  assert.equal(await warning.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  if(process.env.PIPI_REPO_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_REPO_SHOTS,'station-warning.png')});
  assert.equal(stored().sources.find(s=>s.id==='pipi').key,'station-old');
  assert.equal(await key.inputValue(),'station-warn');
  await key.fill('station-ok');await key.blur();await page.locator('#view[data-route=chat]').waitFor();
  const ai=stored();assert.equal(ai.models.find(m=>m.id===ai.assign.chat).model,recommended);
  assert.deepEqual(errors.filter(e=>!/^Failed to load resource: .*409/.test(e)),[]);
});

test('三套皮肤修改地址时显示新密钥提示，撤销地址恢复原提示',async t=>{
  const initialState=()=>{
    const state=seed(),source=state.settings.ai.sources.find(item=>item.id==='alpha');
    Object.assign(source,{name:'主力聚合中转站',template:'compatible',kind:'chat'});
    state.settings.ai.models=state.settings.ai.models.filter(m=>m.kind!=='rerank');
    state.settings.ai.assign.rerank='';
    return state;
  };
  const {page,writes,errors}=await isolated(t,{width:430,height:932,deviceScaleFactor:2,initialState});
  for(const skin of ['classic','moon','waterdrop']){
    await page.evaluate(s=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(s);Pipi.refresh();},skin);
    const card=page.locator('[data-provider-card=alpha]'),toggle=card.locator('[data-provider-toggle]');
    if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.tap();
    assert.equal(await card.locator('[data-provider-kind]').count(),0);
    const url=card.locator('[name=baseUrl]'),key=card.locator('[name=key]'),note=card.locator('.provider-key-note');
    await url.fill('https://a.test/v1/chat/completions');await url.blur();
    assert.match(await card.innerText(),/接口协议/);
    assert.doesNotMatch(await card.innerText(),/实际请求|chat\/completions\/chat\/completions/);
    assert.equal(await card.locator('[data-provider-fix-url]').innerText(),'一键修正');
    assert.equal(await key.getAttribute('placeholder'),'请填入新地址的 API Key');
    await note.waitFor();assert.match(await note.innerText(),/接口地址已修改/);
    await card.evaluate(async el=>{
      await document.fonts.ready;
      el.scrollIntoView({block:'start',behavior:'instant'});
      el.closest('.model-repo').scrollTop-=9;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    if(skin==='waterdrop'){
      assert.equal(await note.evaluate(el=>getComputedStyle(el).color),'rgb(80, 38, 0)');
      assert.equal(await card.locator('summary').evaluate(el=>getComputedStyle(el).color),'rgb(14, 52, 58)');
    }
    if(process.env.PIPI_W1_FIX_SHOTS){
      const name=skin==='classic'?'1-provider-expanded':skin+'-warehouse';
      await page.screenshot({path:path.join(process.env.PIPI_W1_FIX_SHOTS,'after-w1-'+name+'.png'),animations:'disabled'});
    }
    await url.fill(baseUrl);await url.blur();assert.equal(await key.getAttribute('placeholder'),'已保存，留空保留');
    assert.equal(await note.isVisible(),false);
  }
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
});

test('六栏新增模板、独立渠道、语音调用方式、主聊与回退的真实选择器',async t=>{
  const initialState=()=>{
    const state=seed(),ai=state.settings.ai,main=ai.models.find(m=>m.id==='chat');
    for(const source of ai.sources)if(!source.builtin)source.name='主力聚合中转站';
    main.model='deepseek-chat';
    ai.models.push({...main,id:'alias',model:'my-relay/claude-sonnet',capabilities:['text']},
      {...main,id:'spare',model:'claude-sonnet-4'});
    ai.assign.chatFallbacks=['spare'];ai.assign.image='';ai.assign.stt='';
    Object.assign(ai.models.find(m=>m.kind==='tts'),{model:'speech-2.8-hd',voice:'male-qn-qingse',protocol:'minimax'});
    Object.assign(ai.models.find(m=>m.kind==='image'),{model:'gpt-image-1'});
    Object.assign(ai.models.find(m=>m.kind==='embedding'),{model:'text-embedding-3-small'});
    return state;
  };
  const {page,errors,stored,calls,tests}=await isolated(t,{width:430,height:932,deviceScaleFactor:2,initialState});
  const loc=s=>page.locator(s),tap=s=>loc(s).tap(),tab=kind=>tap('[data-model-category='+kind+']');
  const close=async()=>{await page.keyboard.press('Escape');await loc('#overlay > .model-sheet').waitFor({state:'detached'});};
  const shot=async name=>{
    if(!name||!process.env.PIPI_W1_FIX_SHOTS)return;
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('#toast')).opacity==='0'||document.querySelector('#toast').hidden);
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    await page.screenshot({path:path.join(process.env.PIPI_W1_FIX_SHOTS,'after-w1-'+name+'.png'),animations:'disabled'});
  };
  const names={image:'2-image-add-provider',tts:'3-tts-add-provider',stt:'3-stt-add-provider',embedding:'3-embed-add-provider'};
  for(const kind of kinds){
    await tab(kind);await tap('[data-provider-add]');
    const choices=loc('#overlay [data-template]');await choices.first().waitFor();
    assert.deepEqual(await choices.evaluateAll(list=>list.map(item=>item.dataset.template)),expectedTemplates[kind]);
    if(kind==='chat'){
      assert.deepEqual(await choices.locator('strong').allTextContents(),['OpenAI 兼容','DeepSeek','OpenAI','Gemini','Google Gemini','通义千问',
        '硅基流动','火山方舟（豆包）','智谱 GLM','Moonshot Kimi','MiniMax','Ollama']);
      if(process.env.PIPI_W1_FIX_SHOTS)await choices.evaluateAll(rows=>{
        const body=rows[0].closest('.modal-body'),box=body.getBoundingClientRect();
        // Center the rows from OpenAI through Ollama between the sheet edges.
        body.scrollTop+=(rows[2].getBoundingClientRect().top+rows[rows.length-1].getBoundingClientRect().bottom-box.top-box.bottom)/2;
      });
      await shot('1-add-provider');
    }
    if(kind==='stt')await checkMiMo(page);
    await shot(names[kind]);await close();
  }
  for(const template of expectedTemplates.rerank){
    await tap('[data-provider-add]');await tap('#overlay [data-template='+template+']');
    const form=loc('[data-provider-form]'),url=form.locator('[name=baseUrl]');
    assert.equal(await url.inputValue(),template==='compatible'?'':'https://api.siliconflow.cn/v1');
    if(template==='compatible')await url.fill(baseUrl);
    assert.doesNotMatch(await form.innerText(),/实际请求/);
    assert.equal(await form.locator('[data-provider-preview]').isVisible(),false);
    if(template==='silicon')await url.fill(baseUrl); // Use the isolated origin allowed by the fixture.
    const id=await form.getAttribute('data-provider-form'),key=form.locator('[name=key]');
    await key.fill('mock-only');await key.blur();
    await page.waitForFunction(id=>Pipi.getState().settings.ai.sources.some(item=>item.id===id&&item.keySet),id);
    assert.equal(stored().sources.find(s=>s.id===id).kind,'rerank');
    await tab('chat');assert.equal(await loc('[data-provider-toggle="'+id+'"]').count(),0);await tab('rerank');
  }
  await tab('image');await tap('[data-provider-toggle=alpha-image]');await tap('[data-card-model-edit=image]');
  assert.deepEqual(await loc('#overlay [name=imageProtocol]').evaluate(el=>JSON.parse(el.dataset.pickerOptions).map(row=>row[0])),
    ['auto','openai-images','chat-image','gemini-native-image','async-task']);
  await close();
  await tab('tts');await tap('[data-provider-toggle=alpha-tts]');await tap('[data-card-model-edit=tts]');
  assert.equal(await loc('#overlay [name=voice]').inputValue(),'male-qn-qingse');
  await tap('#overlay .model-parameters summary');await tap('#overlay [name=protocol] + .pipi-picker-trigger');
  await loc('[data-picker-option]').first().waitFor();
  assert.deepEqual(await loc('[data-picker-option] span').allTextContents(),['自动识别（推荐）','OpenAI 兼容语音','MiniMax','BreezeBlue','ElevenLabs']);
  await shot('3-tts-model-params');
  await tap('[data-picker-option][aria-selected=true]');await loc('[data-picker-option]').first().waitFor({state:'hidden'});
  await close();
  await page.evaluate(()=>PipiEngine.openSettings('engine-home'));
  await loc('[data-model-pref=chat]').waitFor();
  assert.equal(await loc('[data-model-pref=image]').count(),1);
  assert.equal(await loc('[data-model-pref=image] strong').innerText(),'拍照与生图');
  assert.equal(await loc('[data-model-pref=chat] .mh-row-val').innerText(),'deepseek-chat');
  await tap('[data-model-pref=chat]');await loc('#overlay [name=preference-model]').first().waitFor();
  assert.deepEqual(await loc('#overlay [name=preference-model]').evaluateAll(list=>list.map(x=>x.value)),['','chat','alias','spare']);
  await shot('1-chat-picker-alias');await close();
  await tap('[data-model-pref=fallbacks]');await loc('#model-fallback-choices').waitFor();
  assert.deepEqual(await loc('[data-fallback-choice]').evaluateAll(list=>list.map(x=>x.dataset.fallbackChoice)),['spare','chat','alias']);
  assert.equal(await loc('[data-fallback-choice=spare]').isChecked(),true);
  assert.doesNotMatch(await loc('#overlay').innerText(),/image|embedding|tts|rerank|stt/i);
  assert.match(await loc('#overlay').innerText(),/半路断流后不会自动重发/);
  assert.doesNotMatch(await loc('#view').innerText(),/gpt-image/i);
  await shot('4-test-and-fallback');
  assert.deepEqual([errors,calls,tests],[[],[],[]]);
});

test('旧千问语音渠道仍可查看、编辑、保留当前协议和删除，其他同址渠道不受影响',async t=>{
  const initialState=()=>{
    const state=seed(),ai=state.settings.ai;
    Object.assign(ai.sources.find(s=>s.id==='alpha-tts'),{name:'旧通义千问',template:'qwen',kind:undefined,kinds:['tts']});
    Object.assign(ai.models.find(m=>m.kind==='tts'),{model:'qwen3-tts-flash',protocol:'qwen-tts',voice:'Cherry'});
    return state;
  };
  const {page,stored,errors}=await isolated(t,{initialState});
  const tap=selector=>page.locator(selector).tap();
  await tap('[data-model-category=tts]');await tap('[data-provider-toggle=alpha-tts]');
  assert.doesNotMatch(await page.locator('#view').innerText(),/实际请求|multimodal-generation/);
  await tap('[data-card-model-edit=tts]');await tap('#overlay .model-parameters summary');
  assert.deepEqual(await page.locator('#overlay [name=protocol]').evaluate(el=>JSON.parse(el.dataset.pickerOptions).map(row=>row[0])),
    ['auto','openai-speech','minimax','breezeblue','elevenlabs','qwen-tts']);
  await page.locator('#overlay [name=voice]').fill('Serena');await tap('#overlay .modal-submit');
  await page.locator('#overlay .provider-model-sheet').waitFor({state:'detached'});
  const model=stored().models.find(m=>m.kind==='tts');
  assert.equal(model.voice,'Serena');assert.equal(model.protocol,'qwen-tts');
  await tap('[data-provider-menu=alpha-tts]');await tap('#overlay [data-sheet="0"]');await tap('#alert-confirm');
  await page.locator('[data-provider-toggle=alpha-tts]').waitFor({state:'detached'});
  assert.equal(stored().assign.tts,'');assert.equal(stored().assign.chat,'chat');assert.deepEqual(errors,[]);
});

test('对话目录与手填均拦截专用型号，允许音频多模态和对话别名',async t=>{
  const blocked=['FunAudioLLM/SenseVoiceSmall','BAAI/bge-m3','eleven_multilingual_v2'];
  const allowed=['my-relay/claude-sonnet','gpt-4o-audio-preview','relay/realtime-preview'];
  const directory=[...blocked,...allowed.slice(0,2),{id:allowed[2],supports_chat:true,output_modalities:['text','audio']}];
  const {page,stored,writes,errors,calls}=await isolated(t,{directory});
  await page.locator('[data-provider-toggle=alpha]').tap();
  const form=page.locator('[data-provider-form=alpha]');
  await form.locator('[data-provider-fetch]').tap();
  const choices=form.locator('[data-provider-candidate]');await choices.first().waitFor();
  assert.deepEqual(await choices.evaluateAll(rows=>rows.map(row=>row.dataset.providerCandidate)),allowed);
  for(const name of blocked){
    await form.locator('[data-provider-manual]').tap();
    const sheet=page.locator('#overlay .provider-model-sheet');
    await sheet.locator('[name=model]').fill(name);await sheet.locator('.modal-submit').tap();
    await sheet.locator('.modal-error').filter({hasText:'不能用于对话'}).waitFor();
    await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
  }
  assert.equal(writes.length,0);
  for(const name of allowed){
    await form.locator('[data-provider-candidate="'+name+'"]').tap();
    await form.locator('.configured-model-item').filter({hasText:name}).waitFor();
  }
  assert.deepEqual(stored().models.filter(m=>m.kind==='chat').map(m=>m.model),['demo-pro',...allowed]);
  assert.equal(calls.length,1);assert.deepEqual(errors,[]);
});
