// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const Models=require('../lib/engine/models.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');

function seed(){
  const state=S.initial();
  for(const module of require('../lib/engine/registry.cjs').modules)
    if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={enabled:false};
  const ai=Models.sanitize(Models.migrate(state)),source=ai.sources.find(item=>item.id==='pipi');
  source.key='FAKE_FIXTURE_ONLY';
  // One older row has only relay capabilities, the other was saved after the directory loaded.
  for(const [id,model] of [['flash','gemini-3.8-flash-按次'],['hydrogen','gemini-4-hydrogen-按次']]){
    const {discovery,capabilities}=Catalog.initialDiscovery(model,source.baseUrl);
    if(id==='hydrogen')Object.assign(discovery,{maxContextTokens:1048576,contextSource:'public-catalog'});
    ai.models.push({id,sourceId:source.id,model,kind:'chat',maxContextTokens:0,capabilities,discovery});
  }
  ai.assign.chat='flash';ai.assign.chatSelections=['flash'];Models.save(state,ai);
  return state;
}

test('同一模型在仓库、编辑、选择器和实际对话预算中使用相同的上下文和能力',async t=>{
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-context-'));
  const state=seed(),errors=[];
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-context-/);
        await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
      }
    }
  });
  t.mock.method(globalThis,'fetch',async url=>{
    assert.match(String(url),/^https:\/\/models\.(dev|opencode\.ai)\/api\.json$/);
    return {ok:true,json:async()=>({google:{models:{
      flash:{id:'gemini-3.8-flash',limit:{context:1048576}},
      hydrogen:{id:'gemini-4-hydrogen',limit:{context:1048576}}
    }}})};
  });
  t.mock.method(require('../lib/providers.cjs'),'request',async()=>assert.fail('unexpected provider request'));
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>structuredClone(state)});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.ok(setup.ok());
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const open=async()=>{
    await page.goto(origin);await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
    await page.evaluate(()=>window.PipiEngine.openSettings('providers'));
  };
  const toggle=page.locator('#view [data-provider-toggle=pipi]');
  const row=id=>page.locator('[data-configured-info="'+id+'"]');
  const pool=id=>page.locator('.repo-pool .model-item').filter({has:page.locator('[data-pool-test="'+id+'"]')}).locator('small').last();
  const read=async id=>[(await row(id).innerText()).replace('\n',' · '),await pool(id).innerText()];
  const ai=async()=>(await (await page.request.get(origin+'/api/engine/config')).json()).ai;
  const known='上下文 1,048,576 · 厂商参考';
  await open();await toggle.click();
  await row('flash').filter({hasText:known}).waitFor();
  await row('flash').evaluate(el=>el.closest('.model-item').scrollIntoView({block:'start'}));
  if(process.env.PIPI_CONTEXT_SHOT)await page.screenshot({path:process.env.PIPI_CONTEXT_SHOT,animations:'disabled'});
  console.log({flash:await read('flash'),hydrogen:await read('hydrogen')});
  const verify=async(id,context,tokens)=>{
    const [upper,lower]=await read(id);
    assert.equal(lower,upper);assert.ok(upper.endsWith(context),upper);
    const saved=JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json);
    const actual=await Models.resolveChat(saved,'chat',{modelId:id});
    assert.equal(actual.capacity.source,context.includes('手动')?'manual':context.includes('未知')?'fallback':'metadata');
    if(context===known)assert.equal(actual.discovery.contextSource,'public-catalog');
    assert.equal(actual.maxContextTokens,tokens);
    assert.equal(upper.split(' · 上下文 ')[0],actual.capabilities.map(cap=>({text:'文本',image:'识图',audio:'音频',tool_use:actual.discovery?.toolMode==='auto'?'工具自动尝试':'工具使用'})[cap]).join(' · '));
    return upper;
  };
  await verify('flash',known,1048576);await verify('hydrogen',known,1048576);
  const sheet=page.locator('#overlay .provider-model-sheet'),status=sheet.locator('#model-capacity-status');
  const restore=async()=>{await page.keyboard.press('Escape');await page.locator('#overlay > .model-sheet').waitFor({state:'hidden'});};
  const checkEditor=async(id,context,limit)=>{
    await page.locator('[data-card-model-edit="'+id+'"]').click();
    await status.filter({hasText:context}).waitFor();
    assert.equal(await sheet.locator('[name=maxContextTokens]').inputValue(),String(limit));
    assert.ok((await status.innerText()).includes((await read(id))[0].split(' · 上下文 ')[0]));
  };
  const preferences=async(detail)=>{
    await page.evaluate(()=>window.PipiEngine.openSettings('engine-home'));
    for(const [purpose,selector] of [['chat','[name=preference-model][value=flash]'],['fallbacks','[data-fallback-choice=flash]']]){
      await page.locator('[data-model-pref="'+purpose+'"]').click();
      const label=page.locator('#overlay label').filter({has:page.locator(selector)}).locator('small');
      await label.filter({hasText:detail}).waitFor();
      assert.equal(await label.innerText(),'屁屁自己的站 · '+detail);
      await restore();
    }
  };
  const save=async()=>{
    const response=page.waitForResponse(res=>res.url()===origin+'/api/engine/models/card');
    await sheet.locator('.modal-submit').click();assert.ok((await response).ok());
    await sheet.waitFor({state:'hidden'});
  };
  await checkEditor('flash',known,0);await restore();
  await preferences((await read('flash'))[0]);
  await open();await pool('flash').filter({hasText:known}).waitFor();
  if(!await row('flash').count())await toggle.click();
  await checkEditor('flash',known,0);
  await sheet.locator('[value=audio]').uncheck();
  await sheet.locator('[name=maxContextTokens]').fill('76543');
  const manual='上下文 76,543 · 手动';
  await status.filter({hasText:manual}).waitFor();await save();
  assert.doesNotMatch(await verify('flash',manual,76543),/音频/);
  const unknown='上下文 128,000 · 未知（暂估，可手改）';
  await page.locator('[data-provider-manual]').click();
  await sheet.locator('[name=model]').fill('new-unknown-按次');await sheet.locator('[name=model]').blur();
  await status.filter({hasText:unknown}).waitFor();await save();
  const id=(await ai()).models.find(m=>m.model==='new-unknown-按次').id;
  await verify(id,unknown,128000);
  await toggle.click();await open();await pool('flash').filter({hasText:manual}).waitFor();
  if(!await row('flash').count())await toggle.click();
  await verify(id,unknown,128000);await checkEditor(id,unknown,0);await restore();
  await verify('hydrogen',known,1048576);
  const detail=await verify('flash',manual,76543);
  await checkEditor('flash',manual,76543);await restore();await preferences(detail);
  assert.deepEqual(errors,[]);
});
