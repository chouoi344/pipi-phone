// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const Models=require('../lib/engine/models.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
const Usage=require('../lib/engine/usage.cjs'),WB=require('../lib/engine/worldbook.cjs');
const baseUrl='https://relay.invalid/v1';
const screenshot=async(page,file)=>{
  if(process.env.PIPI_BATCH2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_BATCH2_SHOTS,file+'.png'),animations:'disabled'});
};
function seed(){
  const s=S.initial();
  for(const module of require('../lib/engine/registry.cjs').modules)
    if(module.settings.some(field=>field.key==='enabled'))s.settings.modules[module.id]={enabled:false};
  S.apply(s,'role.save',{name:'小夏',outreachEnabled:false,momentsAutoEnabled:false});
  const ai=Models.sanitize(Models.migrate(s));
  ai.sources.push({id:'fixture',name:'测试服务',baseUrl,key:'FAKE_FIXTURE_ONLY',kinds:['chat']});
  for(const [id,model,maxContextTokens] of [['glm','glm-5.4',0],['primary','gpt-4o-mini',4096]]){
    const {discovery,capabilities}=Catalog.initialDiscovery(model,baseUrl);
    ai.models.push({id,sourceId:'fixture',model,kind:'chat',maxContextTokens,capabilities,discovery});
  }
  ai.assign.chat='primary';ai.assign.chatSelections=['primary'];Models.save(s,ai);
  S.apply(s,'worldbook.save',{name:'海边小镇',scope:'global',entries:[
    {title:'常驻背景',content:'这里常能看见海鸥。',constant:true},
    {title:'长篇沿革',content:'山'.repeat(2500),keys:['海边'],order:500},
    {title:'灯塔',content:'海岸尽头有灯塔。',keys:['海边']},
    {title:'牧场',content:'山里有牧场。',keys:['草原']}
  ]});
  const roleId=s.roles[0].id;
  const plan=WB.resolveForRole(s,roleId,{messages:[{type:'text',content:'海边'}],maxContextTokens:4096});
  Usage.record(s,{at:Date.now(),purpose:'chat',modelId:'primary',model:'gpt-4o-mini',success:true,inputTokens:18,outputTokens:5,worldbook:WB.diagnostics(plan,roleId)});
  return s;
}
test('设置页静默补全不改编辑草稿，世界书预算、常驻建议和日志可查看',async t=>{
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-batch2-ui-'));
  const directory=Promise.withResolvers(),calls=[],errors=[];
  let app,browser,page;
  t.after(async()=>{
    directory.resolve({ok:false});
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-batch2-ui-/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  t.mock.method(globalThis,'fetch',async url=>{
    assert.match(String(url),/^https:\/\/models\.(dev|opencode\.ai)\/api\.json$/);
    return directory.promise;
  });
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,route,options)=>{
    calls.push([route,options.method]);
    return {data:[{id:'glm-5.4'},{id:'late-catalog'},{id:'relay-chat',contextWindow:'128K',supports_vision:false,supports_tools:false},
      {id:'vip-deepseek-v4.1-flash-free'},{id:'unknown-alias'}]};
  });
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:seed,providerUrlAllowlist:[baseUrl]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(4000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.equal(setup.ok(),true);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  await page.goto(origin);await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
  const run=async(name,check)=>t.test(name,async()=>{
    try{await check();}
    catch(error){await screenshot(page,'failure-'+name);throw error;}
  });
  await run('模型',async()=>{
    await page.evaluate(()=>window.PipiEngine.openSettings('providers'));
    await page.locator('#view [data-provider-toggle="fixture"]').click();
    const form=page.locator('#view [data-provider-form]'),sheet=page.locator('#overlay .provider-model-sheet');
    const info=name=>form.locator('[data-candidate-info="'+name+'"]');
    assert.match(await form.locator('[data-configured-info="glm"]').innerText(),/识图.*工具使用[\s\S]*1,000,000.*厂商参考/);
    assert.match(await form.locator('[data-configured-info="primary"]').innerText(),/4,096.*手动/);
    await form.locator('[data-provider-fetch]').click();
    await info('late-catalog').waitFor();
    assert.match(await info('late-catalog').innerText(),/未知（暂估，可手改）/);
    assert.match(await info('relay-chat').innerText(),/128,000.*本站声明/);
    assert.doesNotMatch(await info('relay-chat').innerText(),/识图|工具/);
    const addAndEdit=async name=>{
      await form.locator('[data-provider-candidate="'+name+'"]').click();
      const row=form.locator('.configured-model-item').filter({hasText:name});
      await row.locator('[data-card-model-edit]').click();
      return row;
    };
    const pending=await addAndEdit('late-catalog');
    const status=sheet.locator('#model-capacity-status'),limit=sheet.locator('[name=maxContextTokens]');
    await status.filter({hasText:'未知'}).waitFor();assert.equal(await limit.inputValue(),'0');
    await sheet.locator('[value=audio]').check();await limit.fill('7100');
    await status.filter({hasText:'手动'}).waitFor();
    directory.resolve({ok:true,json:async()=>({example:{models:{test:{id:'late-catalog',limit:{context:32768},modalities:{input:['text','image']},tool_call:false}}}})});
    await pending.locator('[data-configured-info]').filter({hasText:'32,768'}).waitFor({state:'attached'});
    await status.filter({hasText:'识图'}).waitFor();
    assert.equal(await limit.inputValue(),'7100');assert.ok(await sheet.locator('[value=audio]').isChecked());
    assert.equal(await sheet.locator('[value=tool_use]').isChecked(),false);
    await screenshot(page,'edit');
    await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});
    await pending.locator('[data-card-model-remove]').click();await page.locator('#alert-confirm').click();
    assert.equal(await page.evaluate(()=>window.PipiModels.hasUnsavedDraft()),false);
    await info('relay-chat').evaluate(el=>el.scrollIntoView({block:'center'}));
    await screenshot(page,'models');
    await addAndEdit('vip-deepseek-v4.1-flash-free');
    await status.filter({hasText:'厂商参考'}).waitFor();assert.equal(await limit.inputValue(),'0');
    const response=page.waitForResponse(res=>res.url()===origin+'/api/engine/models/card');
    await sheet.locator('.modal-submit').click();await sheet.waitFor({state:'hidden'});assert.ok((await response).ok());
    const {ai}=await (await page.request.get(origin+'/api/engine/config')).json();
    assert.equal(ai.assign.chat,'primary');assert.equal(ai.models.find(m=>m.id==='primary').maxContextTokens,4096);
    assert.equal(ai.models.find(m=>m.model==='vip-deepseek-v4.1-flash-free').maxContextTokens,0);
    await page.waitForFunction(()=>!window.PipiModels.hasUnsavedDraft());
  });
  await run('世界书',async()=>{
    await page.evaluate(()=>window.Pipi.showView('worldbooks'));
    await page.locator('#view [data-wb-action=tester]').click();
    const view=page.locator('#overlay'),out=view.locator('[data-wb-test-out]');
    await view.locator('[data-wb-test-input]').fill('去海边');
    await out.filter({hasText:'预计带入 2 条'}).waitFor();
    assert.match(await view.locator('[data-wb-tok]').innerText(),/1024/);
    assert.match(await view.locator('[data-wb-model]').innerText(),/gpt-4o-mini/);
    await out.locator('summary').filter({hasText:'空间不足跳过 1 条'}).click();
    assert.match(await out.innerText(),/长篇沿革/);assert.match(await out.innerText(),/未匹配 1 条/);
    await view.locator('.wb-history > summary').click();
    await view.locator('.wb-tester').evaluate(el=>el.scrollIntoView({block:'center'}));
    await screenshot(page,'worldbook');
    await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());
    await page.locator('#view .wb-card-main').first().click();
    await page.locator('#view [data-wb-action=edit-entry]').filter({hasText:'常驻背景'}).click();
    const content=page.locator('#overlay [name=content]'),tip=page.locator('#overlay [data-wb-long-constant]');
    await content.fill('山'.repeat(1200));await tip.waitFor();await content.fill('短句');await tip.waitFor({state:'hidden'});
    await page.locator('#overlay .modal-close').first().click();
  });
  await run('用量日志',async()=>{
    await page.evaluate(()=>window.PipiUsage.open());
    await page.locator('#view [data-usage-tab=logs]').click();
    await page.locator('#view [data-usage-record]').first().click();
    const report=page.locator('#overlay .wb-report');
    await report.locator('summary').filter({hasText:'已带入 2 条'}).click();
    assert.match(await report.innerText(),/灯塔/);
    await page.setViewportSize({width:1280,height:850});
    assert.ok(await report.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await screenshot(page,'usage');
  });
  assert.deepEqual(calls,[['/models','GET']]);assert.deepEqual(errors,[]);
});

test('刷新保存按字段保留本站限制，解绑失去识图的转述用途',async t=>{
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-refresh-'));
  let app,browser;
  t.after(async()=>{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-refresh-/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,route)=>{
    assert.equal(route,'/models');
    return {data:[{id:'glm-5.4',contextLength:'16K'},{id:'kimi-k3',contextLength:'8K',supports_vision:false,supports_tools:false}]};
  });
  const s=seed(),ai=Models.sanitize(s.settings.ai);
  for(const [id,model,enabled] of [['glm','glm-5.4',false],['primary','kimi-k3',true]]){
    const {discovery,capabilities}=await Catalog.metadata(model,{baseUrl,entry:{supports_vision:enabled,supports_tools:enabled}});
    Object.assign(ai.models.find(m=>m.id===id),{model,maxContextTokens:0,discovery,capabilities});
  }
  Object.assign(ai.assign,{chat:'primary',caption:'primary',compress:'primary',chatSelections:['primary','glm']});
  Models.save(s,ai);
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>structuredClone(s),providerUrlAllowlist:[baseUrl]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(4000);
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.ok(setup.ok());
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  await page.goto(origin);await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
  await page.evaluate(()=>window.PipiEngine.openSettings('providers'));
  await page.locator('#view [data-provider-toggle="fixture"]').click();
  const form=page.locator('#view [data-provider-form]');
  const response=page.waitForResponse(res=>res.url()===origin+'/api/engine/models/card');
  await form.locator('[data-provider-fetch]').click();assert.ok((await response).ok());
  await form.locator('[data-provider-fetch]:enabled').waitFor();
  const status=form.locator('[data-provider-status]').filter({hasText:'获取到'});
  await status.waitFor();
  const notice=await status.innerText();
  await status.evaluate(el=>el.scrollIntoView({block:'center'}));
  await screenshot(page,'refresh');
  const {ai:saved}=await (await page.request.get(origin+'/api/engine/config')).json();
  Models.save(s,saved);
  const tools=[{type:'function',function:{name:'post_moment',parameters:{type:'object'}}}];
  for(const [id,label,limit] of [['glm','A 只补容量',16000],['primary','B 转述冲突',8000]])await t.test(label,async()=>{
    const m=saved.models.find(m=>m.id===id),sent=[];
    assert.deepEqual([m.maxContextTokens,m.discovery.maxContextTokens,m.discovery.image,m.discovery.tools],[0,limit,false,false]);
    assert.deepEqual(m.capabilities,['text']);assert.equal(m.discovery.manualCapabilities,undefined);
    if(id==='primary'){
      assert.match(notice,/图片转述/);
      assert.deepEqual(saved.assign,{...ai.assign,caption:''});
      assert.equal(Models.resolveCaptionOrImageChat(s,{optional:true}),null);
    }
    const state=structuredClone(s),role=state.roles[0];state.settings.ai.assign.chat=id;
    const target=S.message(state,role,'user','data:image/png;base64,AAAA','image',{meta:{caption:'一片雪地'}});
    const run=()=>require('../lib/engine/pipeline.cjs').run({roleId:role.id,targetId:target.id,getState:()=>state,
      mutate:fn=>({value:fn(state),state}),signal:new AbortController().signal,tools,
      transport:async(_config,_path,{body})=>{sent.push(body);return {choices:[{message:{role:'assistant',content:'冬天到了。'}}]};}});
    await run();
    if(id==='primary'){
      delete target.meta.caption;
      await assert.rejects(run(),{code:'PROVIDER_PROTOCOL_UNSUPPORTED'});
    }
    assert.deepEqual(sent.map(body=>body.model),[m.model]);assert.equal(sent[0].tools,undefined);
    assert.match(JSON.stringify(sent[0].messages),/一片雪地/);
    assert.doesNotMatch(JSON.stringify(sent[0].messages),/image_url|data:image/);
  });
});
