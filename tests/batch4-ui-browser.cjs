// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const {RECOMMENDED_CHAT_MODEL:recommended,BASE_URL}=require('../lib/engine/builtin-source.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const catalog=[{id:'breeze-tts-2'},{id:'gpt-4o-mini',context_length:65536,supports_vision:true},
  {id:recommended,context_length:131072,supports_vision:true,supports_tools:true},{id:'gpt-image-2.5-sunburst'}];
const sizes={phone:[390,844],keyboard:[390,440],desktop:[1280,900]};
for(const skin of ['classic','moon','waterdrop'])for(const [mode,[width,height]] of Object.entries(sizes)){
  test(skin+' '+mode,async t=>{
    const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-b4-'));
    const dataDir=path.join(dir,'data'),profile=path.join(dir,'profile'),calls=[],errors=[],requests=[];
    const shots=process.env.PIPI_BATCH4_OUT,mobile=width<600;
    const key=skin+'-'+mode;
    let context,app,page;
    t.after(async()=>{
      try{await context?.close();}finally{await app?.close();}
      assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-b4-\w{6}$/);
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
      console.log(key,dir,calls,errors);
    });
    for(const name of ['PIPI_SOURCE_URL','PIPI_CHAT_MODEL'])assert.ok(!process.env[name],'请在无站点覆盖的隔离环境运行');
    t.mock.method(globalThis,'fetch',async()=>({ok:false}));
    t.mock.method(require('../lib/providers.cjs'),'request',async(_,route)=>{errors.push('unexpected provider '+route);throw Error('Unexpected provider request');});
    const seed=S.initial();
    for(const m of require('../lib/engine/registry.cjs').modules)if(m.settings.some(item=>item.key==='enabled'))seed.settings.modules[m.id]={enabled:false};
    S.apply(seed,'rolePersona.save',{name:'海边的作家',prompt:'喜欢从海边寄明信片。'});
    S.apply(seed,'worldbook.save',{name:'海边小镇',scope:'global',entries:[
      {title:'常驻背景',content:'这里常能看见海鸥。',constant:true},{title:'灯塔',content:'海岸尽头有灯塔。',keys:['海边']},
      {title:'牧场',content:'山里有牧场。',keys:['草原']}]});
    S.apply(seed,'worldbook.save',{name:'只给小满的日记',scope:'roles'});
    await fs.mkdir(dataDir);activation.seedInstallation(dataDir);
    app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>structuredClone(seed),mediaTimers:false,resetPassword:false,
      fcm:{credentialFile:''},updates:{updateDir:''},waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey,
      providerUrlAllowlist:[BASE_URL],stationProbeRequest:async(config,route,options)=>{
        calls.push([route,options.method]);assert.equal(config.key,'SYNTHETIC-B4');assert.equal(options.body,undefined);
        return {data:catalog};
      }});
    const origin='http://127.0.0.1:'+(await app.listen()).port;
    context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true,
      viewport:{width,height:mode==='keyboard'?844:height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
    page=context.pages()[0]||await context.newPage();page.setDefaultTimeout(5000);
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(/^\/api\/(chat$|engine\/models\/test)/.test(url.pathname)){requests.push(url.pathname);return route.abort();}
      return route.continue();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
    const loc=selector=>page.locator(selector).first(),view=page.locator('#view'),overlay=page.locator('#overlay');
    const ready=async()=>page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
    const click=async selector=>{
      const el=typeof selector==='string'?loc(selector):selector;
      if(mobile)await el.tap();else await el.click();
    };
    const check=async(selector,hit=false)=>{
      const el=loc(selector);await el.waitFor();
      if(hit)await el.evaluate(e=>e.scrollIntoView({block:'center'}));
      await ready();
      const b=await el.evaluate(e=>{
        const {x,y,width:w,height:h}=e.getBoundingClientRect(),mid=document.elementFromPoint(x+w/2,y+h/2);
        return {x,y,w,h,overflow:e.scrollWidth-e.clientWidth,top:e.contains(mid),skin:document.documentElement.dataset.skin};
      });
      assert.equal(b.skin,skin);assert.ok(b.w>0&&b.h>0&&b.x>=-1&&b.x+b.w<=width+1&&b.overflow<=1&&b.y>=-1&&b.y+b.h<=height+1,selector+' '+JSON.stringify(b));
      if(hit)assert.ok(b.top,selector+' occluded '+JSON.stringify(b));
      return b;
    };
    const shot=async(name,selector,target)=>{
      await page.locator('#toast.visible').waitFor({state:'hidden'});
      const box=await check(selector);
      if(target)await check(target,true);
      if(shots)await page.screenshot({path:path.join(shots,key+'-'+name+'.png'),animations:'disabled'});
      console.log(key,name,[box.x,box.y,box.w,box.h].map(Math.round).join(','));
    };
    const role=()=>JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json).roles[0];
    const ai=async()=> (await (await page.request.get(origin+'/api/engine/config')).json()).ai;
    const route=name=>page.locator('#view[data-route="'+name+'"]').waitFor();
    const waitOverlay=()=>page.waitForFunction(()=>!document.querySelector('#overlay')?.childElementCount);
    const field=name=>overlay.locator('[name="'+name+'"]');
    try{
      const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
      assert.equal(setup.status(),200);
      await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
      await page.goto(origin);await route('chats');
      await page.evaluate(async({code,skin})=>{
        PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);
      },{skin,code:activation.code});
      if(mode==='phone'){
        await click('#view [data-nav=discover]');await click('#view [data-action=engine-home]');
        await click('#view [data-model-pref=chat]');
        assert.equal(await overlay.locator('[data-goto-provider-kind]').count(),0);
        await page.keyboard.press('Escape');await waitOverlay();await click('#view [data-action=back]');
        await route('discover');await click('#view [data-action=providers]');
        await route('providers');await waitOverlay();await check('#model-relay',true);
        assert.equal(await overlay.locator('#model-provider-search').count(),0);
        await click('#view [data-action=back]');await route('discover');
        await click('#view [data-nav=chats]');await route('chats');
      }
      await click('#view [data-action=add-role]');
      await field('name').fill('小满');await field('bio').fill('喜欢去海边看书');
      // Chrome has no system IME in headless mode. Shrink the viewport while focused.
      if(mode==='keyboard'){
        assert.equal(await field('bio').evaluate(e=>e===document.activeElement),true);
        await page.setViewportSize({width,height});
      }
      await ready();
      if(mode==='keyboard'){
        await page.waitForFunction(()=>{
          const field=document.querySelector('#overlay [name=bio]'),box=field.getBoundingClientRect();
          return document.activeElement===field&&box.top>=0&&box.bottom<=innerHeight;
        });
        await field('bio').blur();
      }
      assert.match(await overlay.innerText(),/从设定仓库导入人设/);
      assert.equal(await field('prompt').count(),0);
      assert.deepEqual(await overlay.locator('input:visible,textarea:visible').evaluateAll(nodes=>nodes.map(e=>e.name)),['name','remark','wechatId','bio','patText','momentsAutoEnabled','outreachEnabled']);
      await shot('friend','#overlay .page-editor','[data-pick-persona]');
      for(const name of ['momentsAutoEnabled','outreachEnabled']){
        assert.equal(await field(name).isChecked(),true);await click(field(name));assert.equal(await field(name).isChecked(),false);await click(field(name));
      }
      assert.equal(await loc('#friend-usage').innerText(),'开启后会按日程主动联系（产生模型用量）');
      await shot('switches','#overlay .modal-body','[name=outreachEnabled]');
      for(const [name,value] of Object.entries({remark:'小满同学',wechatId:'xm_test',bio:'来看海',patText:'肩膀'}))await field(name).fill(value);
      await click('[data-pick-persona]');await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());
      assert.equal(await field('remark').inputValue(),'小满同学');
      await click('#overlay .modal-submit');await route('chat');
      const r=role();assert.deepEqual([r.name,r.prompt,r.remark,r.wechatId,r.bio,r.patText,r.momentsAutoEnabled,r.outreachEnabled],
        ['小满','','小满同学','xm_test','来看海','肩膀',true,true]);
      const draft='没发出的草稿，回来继续写。';
      await loc('#compose-text').fill(draft);await click('#view [data-action=configure-chat-model]');await route('providers');
      await click('#model-relay');await field('pipi').fill('SYNTHETIC-B4');
      await check('#relay-auto',true);await click('#relay-auto');await route('chat');await waitOverlay();
      assert.equal(await loc('[data-station-notice],[data-station-choice]').count(),0);
      const stored=await ai(),main=stored.models.find(m=>m.id===stored.assign.chat);
      assert.equal(main.model,recommended);assert.equal(main.discovery.maxContextTokens,131072);assert.ok(main.capabilities.includes('image'));
      assert.deepEqual(stored.assign.chatFallbacks,[]);
      assert.equal(await loc('#compose-text').innerText(),draft);
      assert.equal(await view.locator('.model-guide').count(),0);
      await shot('draft','#view','#compose-text');
      await click('#view [data-action=chat-details]');await click('#view [data-action=open-role-config]');
      await loc('#view [data-life-field=bio]').fill('本页未保存');
      assert.equal(await loc('#view [data-basic-persona]').count(),0);
      // A repository binding can change while the configuration draft is open.
      await page.evaluate(({id,roleId})=>Pipi.act('rolePersona.bind',{id,changes:[{roleId,expectedPersonaId:'',selected:true}]}),
        {id:seed.rolePersonas[0].id,roleId:r.id});
      assert.equal(await loc('#view [data-life-field=bio]').inputValue(),'本页未保存');
      assert.equal(await loc('#view [data-life-action=worldbooks]').count(),0);
      await click('#view [data-action=back]');await page.getByRole('alertdialog').waitFor();
      assert.match(await overlay.innerText(),/当前页未保存.*设定仓库和世界书.*不受影响/);
      await shot('persona','#overlay .alert-dialog','#alert-confirm');
      await click('#alert-confirm');await route('chat-info');await waitOverlay();
      assert.equal(role().name,'小满');assert.equal(role().rolePersonaId,seed.rolePersonas[0].id);
      await click('#view [data-action=open-role-config]');await loc('#view .lb-bound-identity').waitFor();
      assert.equal(await loc('#view [data-life-field=name],[data-pick-image=avatar],[data-life-action=worldbooks]').count(),0);
      await click('#view [data-action=back]');await route('chat-info');
      await page.evaluate(()=>Pipi.showView('worldbooks'));await route('worldbooks');
      await click('#view [data-wb-action=tester]');
      await loc('#overlay [data-wb-test-input]').fill('去海边');
      const preview=loc('#overlay [data-wb-test-out]');await preview.filter({hasText:'预计带入 2 条'}).waitFor();
      assert.match(await preview.innerText(),/未匹配 1 条/);assert.match(await loc('#overlay [data-wb-model]').innerText(),/131,072/);
      assert.match(await preview.innerText(),/灯塔/);
      await click(preview.locator('summary').first());assert.doesNotMatch(await preview.innerText(),/灯塔/);
      await click(preview.locator('summary').first());assert.match(await preview.innerText(),/灯塔/);
      await shot('worldbook','#overlay .wb-preview-sheet','[data-wb-test-out] summary');
      await page.keyboard.press('Escape');await waitOverlay();await page.evaluate(()=>Pipi.afterOverlayBack());
      await click('#view [data-action=back]');await route('chat-info');
      const open='#view [data-action=clear-conversation]';await click(open);
      const checkForget=page.getByRole('checkbox',{name:'同时忘掉这段聊天学到的记忆'});
      await checkForget.waitFor();assert.equal(await checkForget.isChecked(),false);await click(checkForget);assert.ok(await checkForget.isChecked());
      await shot('clear','#overlay .alert-dialog','#alert-confirm');
      await click(page.getByRole('alertdialog').getByText('取消',{exact:true}));await waitOverlay();
      const count=()=>app.db.prepare('SELECT COUNT(*) n FROM messages WHERE role_id=?').get(r.id).n;
      assert.equal(count(),1);await click(open);assert.equal(await checkForget.isChecked(),false);
      await click('#alert-confirm');await waitOverlay();assert.equal(count(),0);
      if(mode==='keyboard')await page.setViewportSize({width,height:844});
      if(mode==='desktop'){
        await page.evaluate(()=>PipiEngine.openSettings('providers'));
        await click('#view [data-provider-toggle=pipi]');
        const card=loc('#view [data-provider-form=pipi]');
        await card.locator('[name=key]').fill('SYNTHETIC-B4');await card.locator('[name=key]').blur();
        await page.waitForFunction(()=>!PipiModels.hasUnsavedDraft());
        assert.equal(await loc('[data-station-choice]').count(),0);
        assert.equal((await ai()).assign.chat,stored.assign.chat);
      }
      assert.deepEqual(calls,Array(mode==='desktop'?2:1).fill(['/models','GET']));assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    }catch(error){
      if(shots)await page.screenshot({path:path.join(shots,key+'-failure.png')});
      console.log(key,(await page.locator('body').innerText()).slice(0,530));throw error;
    }
  });
}
