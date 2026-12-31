// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const WB=require('../lib/engine/worldbook.cjs'),Usage=require('../lib/engine/usage.cjs');
const {estimateTokens}=require('../public/worldbook-patterns.js');

function seed(){
  const s=S.initial();
  for(const m of require('../lib/engine/registry.cjs').modules)
    if(m.settings.some(f=>f.key==='enabled'))s.settings.modules[m.id]={enabled:false};
  S.apply(s,'role.save',{name:'阿宁',outreachEnabled:false,momentsAutoEnabled:false});
  S.apply(s,'worldbook.settings.save',{tokenBudget:300});
  const roleId=s.roles[0].id;
  Usage.record(s,{at:Date.now(),purpose:'chat',modelId:'example',model:'历史测试',success:true,inputTokens:18,outputTokens:5,
    worldbook:WB.diagnostics(WB.resolveForRole(s,roleId,{messages:[]}),roleId)});
  return s;
}
const tavern={name:'临空市 · 世界观',entries:{
  0:{comment:'海岸线',constant:true,order:120,content:'海岸尽头有一座白色灯塔。'},
  1:{comment:'花店',key:['玫瑰','花园','花瓣','花香','园丁','花圃','鲜花'],content:'花店在旧街转角。'},
  2:{comment:'沿革',key:['海边'],content:'山'.repeat(1400)},
  3:{comment:'航线',key:['/码头[0-9]{2,3}/i'],content:'港口。',extensions:{scan_depth:5,depth:4}}
}};
test('两份人设共用一本世界书时，好友可以单独取消、重新勾选，刷新后名单与实际生效范围一致',async t=>{
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'wb-card-'));
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^wb-card-\w{6}$/);
        await fs.rm(dir,{recursive:true,maxRetries:3});
      }
    }
  });
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const s=seed(),errors=[];
  S.apply(s,'worldbook.save',{name:'校园设定',scope:'roles',entries:[{title:'校庆',constant:true,content:'九月校庆'}]});
  const book=s.worldbooks[0];
  const card={name:'阿宁',prompt:'同班同学',worldbookIds:[book.id]};
  S.apply(s,'rolePersona.save',card);
  S.apply(s,'rolePersona.save',{...card,prompt:'同事'});
  const [{id},{id:workId}]=s.rolePersonas;
  S.apply(s,'role.save',{id:s.roles[0].id,rolePersonaId:id,remark:'阿宁 · 校园线'});
  S.apply(s,'role.save',{name:'阿宁',rolePersonaId:workId,remark:'阿宁 · 工作线',outreachEnabled:false,momentsAutoEnabled:false});
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>structuredClone(s),mediaTimers:false,
    resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const loc=selector=>page.locator(selector);
  await page.goto(origin);await loc('#view[data-route=chats]').waitFor();
  await page.evaluate(()=>Pipi.showView('me'));await loc('#view [data-action=role-personas]').tap();
  await loc('#view[data-route=role-personas]').waitFor();
  await page.evaluate(id=>Pipi.showView('role-persona-detail',id),id);
  await loc('#view[data-route=role-persona-detail]').waitFor();
  assert.doesNotMatch(await loc('#view').innerText(),/我的身份/);
  for(const [step,checked] of [true,false,true].entries()){
    if(step){await page.reload();await page.waitForFunction(()=>window.Pipi?.getState()?.roles?.length===2);}
    await page.evaluate(id=>Pipi.showView('worldbook-detail',id),book.id);
    await loc('#view [data-wb-action=edit-scope]').tap();
    const choices=loc('#overlay [name=roleIds]');
    await choices.first().waitFor({state:'attached'});
    assert.deepEqual(await choices.evaluateAll(items=>items.map(e=>e.checked)),[true,checked]);
    const state=await (await page.request.get(origin+'/api/state')).json();
    assert.deepEqual(state.roles.map(role=>WB.resolveForRole(state,role.id).matched.length),[1,Number(checked)]);
    if(process.env.PIPI_SCOPE_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_SCOPE_SHOTS,'scope-'+step+'.png'),animations:'disabled'});
    if(step===2)break;
    await loc('#overlay .rp-friend').nth(1).tap();
    await loc('#overlay .modal-submit').tap();
    await loc('#overlay .modal-submit').waitFor({state:'detached'});
  }
  assert.deepEqual(errors,[]);
});

test('世界书 · 空书架、酒馆导入、词条编辑与独立触发预览，三皮肤双视口',async t=>{
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'wb-ui-')),errors=[],requests=[];
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^wb-ui-\w{6}$/);
        await fs.rm(dir,{recursive:true,maxRetries:3});await assert.rejects(fs.access(dir),{code:'ENOENT'});console.log('Removed',dir);
      }
    }
  });
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:seed,mediaTimers:false,resetPassword:false,
    fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const page=await browser.newPage({isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin||/^\/api\/(chat$|engine\/(models\/test|voices))/.test(url.pathname)){
      errors.push(url.pathname);return route.abort();
    }
    if(url.pathname==='/api/engine/worldbook/preview')requests.push(req.postDataJSON());
    return route.continue();
  });
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const loc=s=>page.locator(s),tap=s=>loc(s).first().tap(),cmd=name=>tap('#view [data-wb-action='+name+']');
  const field=name=>loc('#overlay > .page-editor [name='+name+']');
  const back=async()=>{await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());};
  const waitClosed=async()=>{await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);await page.evaluate(()=>Pipi.afterOverlayBack());};
  const save=async()=>{await tap('#overlay .modal-submit');await waitClosed();};
  const route=name=>loc('#view[data-route="'+name+'"]').waitFor();
  const pick=async(name,index)=>{
    await tap('#overlay [name='+name+'] + .pipi-picker-trigger');
    await tap('[data-picker-option="'+index+'"]');
    await page.evaluate(()=>Pipi.afterOverlayBack());
  };
  const fits=async()=>assert.deepEqual(await loc('#view .wb-page,.wb-header,.wb-card,.wb-entry-card,#overlay .modal-body,.wb-entry-form,.wb-tester').evaluateAll(nodes=>
    nodes.filter(n=>n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>innerWidth+1).map(n=>[n.className,n.scrollWidth,n.clientWidth])),[]);
  const state=async()=> (await (await page.request.get(origin+'/api/state')).json()).worldbooks;
  await page.goto(origin);await route('chats');
  await page.evaluate(()=>Pipi.showView('worldbooks'));await route('worldbooks');
  for(const skin of ['classic','moon','waterdrop'])for(const [width,height] of [[360,800],[390,844]]){
    const key=skin+'-'+width;
    const shot=async name=>{
      await fits();
      if(process.env.PIPI_WB_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_WB_SHOTS,key+'-'+name+'.png'),animations:'disabled'});
    };
    try{
      await page.setViewportSize({width,height});
      await page.evaluate(skin=>{PipiSkins.configure({moonActivated:true,waterdropActivated:true});PipiSkins.select(skin);},skin);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
      await loc('#view .wb-blank').waitFor();
      assert.doesNotMatch(await loc('#view').innerText(),/咖啡馆|橘猫|创建第一本/);
      assert.equal(await loc('#view [data-wb-action=create-book]').count(),1);
      assert.equal(await loc('#view .header-actions button').count(),1);
      await shot('empty');
      await cmd('create-book');await field('name').fill('远航手册');await field('description').fill('仅用于航行时的设定');
      await save();await route('worldbook-detail');
      assert.equal(await loc('#view [data-wb-action=create-entry]').count(),1);
      await cmd('create-entry');await field('title').fill('潮汐');
      await tap('#overlay [data-mode=const]');await field('content').fill('山'.repeat(2000));
      await loc('[data-wb-long-constant]').waitFor();await field('content').fill('潮汐每日起落。');await save();
      await tap('#view .back-btn');await route('worldbooks');
      const file=page.waitForEvent('filechooser');await cmd('import-json');
      await (await file).setFiles({name:'临空市.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(tavern))});
      await loc('#overlay .wb-form').waitFor();assert.match(await loc('#overlay').innerText(),/SillyTavern/);
      assert.equal(await field('scope').inputValue(),'roles');
      await save();await route('worldbook-detail');
      assert.equal(await loc('#view .wb-tester').count(),0);
      assert.match(await loc('#view .wb-entries').innerText(),/权重 120/);
      assert.match(await loc('#view .wb-entries').innerText(),/\+1/);
      await cmd('edit-scope');await tap('#overlay [data-scope=roles]');await tap('#overlay .rp-friend');await save();
      assert.match(await loc('.wb-scope-pill').innerText(),/已绑：阿宁/);
      await shot('entries');
      for(const enabled of [false,true]){
        await cmd('toggle-entry');
        await loc('#view .wb-entry-card').first().locator('[role=switch][aria-checked='+enabled+']').waitFor();
      }
      for(const [filter,n] of [['constant',1],['keyword',3],['all',4]]){
        await tap('#view [data-filter='+filter+']');assert.equal(await loc('#view .wb-entry-card').count(),n);
      }
      await cmd('create-entry');
      await field('title').fill('港口灯火');
      await field('keys').fill('灯塔');await field('keys').press('Enter');
      await field('keys').fill('小路、码头,旧街\n港口');
      assert.equal(await loc('.wb-kw-chip').count(),4);
      await tap('[data-wb-remove="1"]');assert.equal(await field('keys').inputValue(),'港口');
      await tap('[data-wb-write]');
      const writer=loc('#overlay > .wb-writer'),text=writer.locator('textarea');
      await text.fill('夜里，灯塔会亮起。');
      const paint=await writer.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).backgroundImage,getComputedStyle(el.querySelector('.modal-body')).backdropFilter]);
      if(skin==='classic')assert.equal(paint[0],'rgb(255, 255, 255)');
      if(skin==='moon')assert.deepEqual(paint.slice(0,2),['rgb(255, 253, 244)','none']);
      if(skin==='waterdrop'){assert.match(paint[1],/waterdrop/);assert.match(paint[2],/blur/);}
      await shot('writer');
      await page.setViewportSize({width,height:420});await page.evaluate(()=>{document.documentElement.dataset.pipiSoftKeyboard='true';});
      await page.waitForFunction(()=>{const el=document.querySelector('.wb-writer textarea');return el.clientHeight>90&&el.getBoundingClientRect().bottom<=innerHeight;});
      await page.setViewportSize({width,height});await page.evaluate(()=>{delete document.documentElement.dataset.pipiSoftKeyboard;});
      if(width===360)await tap('#overlay > .wb-writer .modal-back');else await page.goBack();
      await writer.waitFor({state:'detached'});await page.evaluate(()=>Pipi.afterOverlayBack());
      assert.equal(await field('content').inputValue(),'夜里，灯塔会亮起。');
      assert.match(await loc('[data-wb-entry-count]').innerText(),/9 \/ 20000 字 · 约 \d+ T/);
      await shot('edit');
      await tap('.wb-adv-details summary');await field('order').fill('0');await pick('position',2);
      await pick('scanDepth',7);await pick('matchMode',1);await pick('secondaryMode',1);
      await field('secondaryKeys').fill('停电,关闭');
      for(const name of ['caseSensitive','allowInbound','allowOutbound'])await tap('[name='+name+'] + .native-switch');
      await shot('advanced');
      await save();
      const book=(await state()).find(b=>b.name===tavern.name),entry=book.entries.find(e=>e.title==='港口灯火');
      assert.deepEqual(entry.keys,['灯塔','码头','旧街','港口']);
      assert.deepEqual([entry.order,entry.scanDepth,entry.position,entry.caseSensitive,entry.secondaryMode,entry.secondaryKeys,entry.matchMode,entry.excludeRecursion,entry.preventRecursion],
        [0,7,'before_char',true,'not_any',['停电','关闭'],'whole_word',true,true]);
      await loc('#view .wb-entry-open').filter({hasText:'航线'}).tap();
      assert.equal(await field('scanDepth').inputValue(),'5');
      await tap('.wb-adv-details summary');await pick('matchMode',0);await pick('matchMode',2);
      assert.equal(await field('keys').inputValue(),'/码头[0-9]{2,3}/i');
      await field('keys').fill('[');await tap('#overlay .modal-submit');
      await loc('.modal-error').filter({hasText:'正则'}).waitFor();
      await field('keys').fill('/码头[0-9]{2,3}/i');await save();
      const edited=(await state()).find(b=>b.id===book.id).entries.find(e=>e.title==='航线');
      assert.deepEqual([edited.matchMode,edited.keys,edited.depth],['regex',['/码头[0-9]{2,3}/i'],4]);
      const preview=async detail=>{
        await cmd('tester');await loc('#overlay .wb-tester').waitFor();
        if(!detail){
          await tap('.wb-tester .pipi-picker-trigger');await tap('[data-picker-option="1"]');
          await page.evaluate(()=>Pipi.afterOverlayBack());
        }
        await loc('[data-wb-test-input]').fill('去海边看玫瑰');
        const out=loc('[data-wb-test-out]');
        await out.filter({hasText:'空间不足跳过 1 条'}).waitFor();
        assert.match(await out.innerText(),/花店/);assert.match(await out.innerText(),/未匹配 2 条/);
        assert.equal((await out.innerText()).includes('潮汐'),!detail);
        assert.match(await loc('[data-wb-tok]').innerText(),/300T/);
        await loc('.wb-history').waitFor();
        await shot(detail?'detail-preview':'preview');
        const before=requests.length;
        await loc('[data-wb-test-input]').fill('关闭后不请求');
        await back();await waitClosed();
        if(key==='classic-360')await page.waitForTimeout(350);
        assert.equal(requests.length,before,'closing cancels pending preview before the next open');
      };
      await preview(true);
      await tap('#view .back-btn');await route('worldbooks');
      assert.equal(await loc('#view .wb-tester').count(),0);
      const card=loc('#view .wb-card').filter({hasText:tavern.name});
      const stats=await card.locator('.wb-card-tags').innerText();
      assert.match(stats,/常驻 1/);assert.match(stats,/关键词 4/);
      assert.ok(stats.includes('约 '+book.entries.reduce((n,e)=>n+estimateTokens(e.content),0)+' T'));
      await shot('shelf');
      await loc('#wb-search').fill('玫瑰');
      assert.equal(await loc('#view .wb-card').count(),1);
      await cmd('clear-search');
      assert.equal(await loc('#view .wb-card').count(),2);
      if(key==='classic-360'){
        await card.locator('[data-wb-action=book-menu]').tap();
        const download=page.waitForEvent('download');
        await tap('#overlay [data-sheet="1"]');
        const file=await download;
        const local=await file.path(),json=JSON.parse(await fs.readFile(local,'utf8'));
        assert.equal(json.format,'pipi-worldbook');
        const exported=json.book.entries.find(e=>e.title==='港口灯火');
        for(const name of ['keys','order','position','scanDepth','secondaryMode','secondaryKeys','matchMode','caseSensitive','preventRecursion','excludeRecursion'])
          assert.deepEqual(exported[name],entry[name]);
        await file.delete();await assert.rejects(fs.access(local),{code:'ENOENT'});console.log('Removed',local);await waitClosed();
      }
      for(const enabled of [false,true]){
        await card.locator('[role=switch]').tap();
        await card.locator('[aria-checked='+enabled+']').waitFor();
      }
      await preview(false);
      await page.evaluate(async()=>{
        for(const book of [...Pipi.getState().worldbooks])await Pipi.act('worldbook.delete',{id:book.id});
        Pipi.refresh();
      });
      assert.deepEqual(errors,[]);console.log('PASS',key);
    }catch(e){
      console.error(key,errors,await loc('#overlay').innerText().catch(()=>''));await shot('failure');throw e;
    }
  }
  assert.ok(requests.some(r=>r.roleId));
  assert.deepEqual(errors,[]);
});
