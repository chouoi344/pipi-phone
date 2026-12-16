// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {chromium} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs');
const {fixture} = require('./ui-page-audit-browser.cjs');
const S = require('../lib/state.cjs');
const Models = require('../lib/engine/models.cjs');
const shots = process.env.PIPI_DETAIL_SHOTS;
const voiceEmpty = '请先在「发现 → 模型仓库」添加或启用语音模型，再到「发现 → 模型配置 → 发语音模型」中选择。';
const voiceUnselected = '请在「发现 → 模型配置 → 发语音模型」中选择语音模型。';
const speechHint = '请先在「发现 → 模型配置」里选择「语音转文字」模型。';
const baseUrl = 'https://example.invalid/v1';

function seed(){
  const s=fixture(),ai=Models.sanitize(s.settings.ai);
  ai.sources.push({id:'ui-demo',name:'演示渠道',baseUrl,key:'mock-only',kinds:['chat','tts']});
  for(const name of ['demo-alpha','demo-beta']){
    ai.models.push({id:name,sourceId:'ui-demo',kind:'chat',model:name,capabilities:['text']});
  }
  Object.assign(ai.assign,{chat:'demo-alpha',chatSelections:['demo-alpha']});
  Models.save(s,ai);
  S.apply(s,'favorite.save',{content:'收藏中的笔记'});
  S.apply(s,'rolePersona.save',{name:'南枝',city:'上海',prompt:'住在海边。'});
  S.apply(s,'rolePersona.save',{name:'雨后散步'.repeat(10)+'Reader'.repeat(5),prompt:'喜欢散步。'});
  S.message(s,s.roles[0],'assistant','[语音]','voice',{meta:{duration:3}});
  return s;
}

test('单页排版、提示与未开放入口 · 隔离账号，禁用模型请求',async t=>{
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  if(shots)await fs.mkdir(shots,{recursive:true});
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const calls=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async (_,route)=>{
    calls.push(route);
    throw Error('Unexpected provider request');
  });
  for(const skin of ['classic','moon','waterdrop'])for(const [width,height] of [[360,800],[390,844]]){
    const key=skin+'-'+width;
    await t.test(key,async tt=>{
      const root=process.env.PIPI_VALIDATION_DIR||os.tmpdir();
      const dir=await fs.mkdtemp(path.join(root,'ui-details-'));
      let app,context;
      tt.after(async()=>{
        try{await context?.close();}finally{
          try{await app?.close();}finally{
            await fs.rm(dir,{recursive:true,maxRetries:3});
            await assert.rejects(fs.access(dir),{code:'ENOENT'});
          }
        }
      });
      const state=seed(),role=state.roles[0],errors=[];
      app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>structuredClone(state),
        mediaTimers:false,resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[baseUrl]});
      const origin='http://127.0.0.1:'+(await app.listen()).port;
      context=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
      await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
      const page=await context.newPage();
      page.setDefaultTimeout(3500);
      page.on('pageerror',err=>errors.push(err.message));
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin||/^\/api\/(chat$|restore|voice\/|engine\/(voices|models\/test))/.test(url.pathname)){
          errors.push(url.pathname);
          return route.abort();
        }
        if(url.pathname==='/api/engine/models/list'){
          const models=Array.from({length:43},(_,i)=>({model:(i<4?'match':'item')+'-'+i}));
          return route.fulfill({json:{models}});
        }
        return route.continue();
      });
      const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离账号',password:'Only-for-ui-tests-342'}});
      assert.equal(setup.status(),200);
      const first=s=>page.locator(s).first(),wait=s=>first(s).waitFor(),tap=s=>first(s).tap();
      const text=s=>first(s).innerText();
      const idle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const shot=async name=>{
        await idle();
        assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
        if(shots)await page.screenshot({path:path.join(shots,key+'-'+name+'.png'),animations:'disabled'});
      };
      const show=async(name,arg)=>{
        await page.evaluate(([n,a])=>Pipi.showView(n,a,false,true),[name,arg]);
        await wait('#view[data-route="'+name+'"]');
      };
      const noSheet=async()=>{
        await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);
        await page.evaluate(()=>Pipi.afterOverlayBack());
      };
      const close=async()=>{
        await page.evaluate(()=>Pipi.closeModal());
        await noSheet();
      };
      await page.goto(origin);
      await wait('#view[data-route=chats]');
      await page.evaluate(async k=>{
        PipiSkins.configure({waterdropActivated:true,moonActivated:true});
        await PipiSkins.select(k);
      },skin);

      await show('favorites');
      await first('#view [data-favorite-id]').dispatchEvent('contextmenu');
      await page.locator('#overlay .sheet-action').filter({hasText:'多选'}).tap();
      const back='#view .back-btn[aria-label="取消选择"]';
      await wait(back);
      assert.equal(await text(back),'取消');
      assert.ok(await first(back).evaluate(el=>{
        const r=document.createRange();r.selectNodeContents(el);
        const b=r.getBoundingClientRect(),header=el.closest('header').getBoundingClientRect();
        return r.getClientRects().length===1 && b.left>=0 && b.right<el.closest('header').querySelector('h2').getBoundingClientRect().right &&
          b.top>=header.top && b.bottom<=header.bottom && el.scrollWidth<=el.clientWidth+1;
      }));
      await shot('favorites');
      await tap(back);
      await wait('#view .back-btn[aria-label=返回] .icon');
      await show('contact-tags');
      assert.equal(await text('#view .contact-tags-note'),'可在好友资料的「设置备注和标签」中添加或修改');
      await shot('tags');
      await tap('#view [data-nav=tag-contacts]');
      await wait('#view[data-route=tag-contacts]');
      assert.equal(await page.locator('#view .contact-tags-note').count(),0);

      await show('about');
      await tap('#view [data-action=connection-diagnostics]');
      await wait('#overlay [data-copy-checkup]');
      assert.equal(await text('#overlay .page-note'),'最近 50 条记录仅保存在本机。');
      assert.equal(await text('#overlay .modal-submit'),'复制诊断');
      assert.equal(await text('#overlay [data-copy-checkup]'),'复制完整体检单');
      assert.equal(await page.locator('#overlay pre').count(),0);
      assert.doesNotMatch(await text('#overlay .modal-body'),/[{}]/);
      assert.ok(await first('#overlay .modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await shot('diagnostics');
      await close();

      await show('backup');
      await tap('#view [data-action=download-backup]');
      await tap('#overlay [name=includeModelKeys]');
      const download=page.waitForEvent('download');
      await tap('#overlay .modal-submit');
      await wait('#toast.visible');
      assert.match(await text('#toast'),/备份已开始下载/);
      const picker=page.waitForEvent('filechooser');
      await tap('#view [data-action=restore-backup]');
      const input=await picker;
      assert.ok(await first('#toast.visible').isVisible());
      await input.setFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from('{}')});
      await wait('#overlay [name=confirmed]');
      assert.ok(await first('#toast').evaluate(el=>!el.classList.contains('visible') && getComputedStyle(el).display==='none'));
      assert.match(await text('#overlay .inline-note'),/覆盖当前业务资料.*未包含模型 API Key/s);
      await shot('restore');
      await close();
      await (await download).delete();

      await show('chat-info',role.id);
      await wait('#view [data-action=coming-strong-alert]');
      assert.match(await text('#view [data-action=coming-strong-alert]'),/强提醒/);
      await shot('strong');
      await show('chat-search',role.id);
      for(const [id,label] of [['file','文件'],['mini','小程序']]){
        const control='#view [data-action=coming-search-'+id+']';
        await wait(control);
        assert.match(await text(control),new RegExp(label));
      }
      await shot('unopened');
      await show('chat',role.id);
      const bubble=first('#view .voice-body [data-bubble]');
      await bubble.scrollIntoViewIfNeeded();
      await bubble.dispatchEvent('contextmenu');
      await page.getByRole('menuitem',{name:'转文字'}).tap();
      assert.equal(await text('#view .transcript-error'),speechHint);
      await tap('#view [data-action=toggle-panel]');
      await tap('#view .compose-dictation');
      await wait('#toast.visible');
      assert.equal(await text('#toast'),speechHint);
      await shot('dictation');
      await tap('#toast');

      await page.evaluate(()=>PipiEngine.refreshConfig());
      await show('engine-module','schedule');
      await wait('#schedule-parameters-form');
      assert.match(await text('#view'),/天气和衣柜可在各自的「好友配置」里调整，所在地区请在对应「人设档案」中设置。/);
      await shot('schedule');
      await show('engine-module','voice');
      assert.equal(await text('#voice-model-hint'),voiceEmpty);
      await shot('engine');
      await show('providers');
      await tap('#view [data-provider-toggle=ui-demo]');
      await tap('#view [data-provider-fetch]');
      await wait('#view [data-provider-candidate]');
      const search=first('#view [data-provider-query]');
      for(const [query,counts] of [['',['2','43']],['match',['0 / 2','4 / 43']],['demo-alpha',['1 / 2','0 / 43']],['item',['0 / 2','39 / 43']],['   ',['2','43']]]){
        await search.fill(query);
        const actual=await page.locator('#view [data-provider-form] .model-count').allTextContents();
        assert.deepEqual(actual,counts,query);
        if(query==='match'){
          assert.equal(await page.locator('#view [data-provider-candidate]').count(),4);
          await search.evaluate(el=>el.scrollIntoView({block:'start'}));
          await shot('matches');
        }
      }
      await search.fill('');
      const [short,long]=state.rolePersonas.slice(-2);
      const cmd=action=>tap('#view [data-rp-action="'+action+'"]');
      await show('role-persona-detail',short.id);
      await cmd('city');
      assert.match(await text('#overlay .rp-city-card [name=region] span'),/^暂不设置/);
      await shot('city');
      await tap('#overlay [name=region][value=""]');
      await noSheet();
      assert.match(await text('#view [data-rp-action=city]'),/未设置/);
      await cmd('save');
      await page.waitForFunction(()=>document.querySelector('#view .rp-save:disabled')&&!PipiPersonas.busy());
      assert.equal(await page.evaluate(id=>Pipi.getState().rolePersonas.find(p=>p.id===id).city,short.id),'');
      await tap('#toast.visible');
      await tap('#view [data-tab=voice]');
      const checkVoiceHint=async(label,expected)=>{
        await cmd('voice');
        assert.equal(await text('#overlay .rp-sheet [role=status]'),expected);
        await shot('voice-'+label);
        await close();
        assert.equal(await page.locator('#view [data-rp-action=preview]').count(),0);
      };
      await checkVoiceHint('empty',voiceEmpty);
      await page.evaluate(async()=>{
        const model={id:'sample-tts',kind:'tts',sourceId:'ui-demo',model:'demo-tts',capabilities:[]};
        await Pipi.api('/api/engine/models/card',{source:{id:model.sourceId},kind:'tts',expectedExisting:true,updates:[[model.id,model]]});
        PipiEngine.acceptConfig(await Pipi.api('/api/engine/models/assign',{assign:{tts:''}}));
      });
      await checkVoiceHint('unselected',voiceUnselected);
      const slot='#view [data-model-pref=tts]',slotValue=slot+' .mh-row-val';
      await show('engine-home');
      await tap(slot);
      await tap('#overlay [name=preference-model][value=sample-tts]');
      await noSheet();
      assert.equal(await text(slotValue),'demo-tts');
      assert.equal(await page.evaluate(()=>Pipi.getState().voiceAvailability.modelReady),true);
      const setSpeechEnabled=async enabled=>{
        await show('providers');
        await tap('#view [data-model-category=tts]');
        if(!await first('#view [data-provider-form=ui-demo]').isVisible())await tap('#view [data-provider-toggle=ui-demo]');
        await tap('#view [data-card-model-enabled=sample-tts][aria-checked='+!enabled+']');
        await page.waitForFunction(value=>!PipiModels.hasUnsavedDraft()&&Pipi.getState().voiceAvailability.modelReady===value,enabled);
        await tap('#toast.visible');
        assert.deepEqual(await page.evaluate(()=>{
          const ai=Pipi.getState().settings.ai;
          return [ai.assign.tts,ai.models.find(m=>m.id===ai.assign.tts).enabled];
        }),['sample-tts',enabled]);
        await show('engine-home');
      };
      await setSpeechEnabled(false);
      assert.equal(await text(slotValue),'已停用');
      await shot('disabled-slot');
      await tap(slot);
      assert.deepEqual(await page.locator('#overlay [name=preference-model]').evaluateAll(list=>list.map(el=>el.value)),['']);
      assert.equal(await text('#overlay .model-sheet [role=status]'),voiceEmpty);
      await close();
      await show('role-persona-detail',short.id);
      await tap('#view [data-tab=voice]');
      await checkVoiceHint('disabled',voiceEmpty);
      await setSpeechEnabled(true);
      assert.equal(await text(slotValue),'demo-tts');
      for(const [item,rows] of [[short,1],[long,2]]){
        await show('role-persona-detail',item.id);
        await cmd('make-friend');
        await wait('#alert-title');
        assert.equal(await first('#alert-title').textContent(),'已创建好友「'+item.name+'」');
        const metrics=await first('#alert-title').evaluate(el=>{
          const style=getComputedStyle(el);
          return [Math.round(el.offsetHeight/parseFloat(style.lineHeight)),style.webkitLineClamp,el.scrollHeight>el.clientHeight+1];
        });
        assert.deepEqual(metrics,[rows,'2',rows===2]);
        await shot('created-'+rows);
        await tap('.alert-actions [data-close]');
        await noSheet();
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(calls,[]);
    });
  }
});
