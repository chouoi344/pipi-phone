// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),Panel=require('../lib/engine/life-panel.cjs');
const Outreach=require('../lib/engine/modules/outreach.cjs'),Moments=require('../lib/engine/modules/life-moments.cjs');
const flags=view=>[view.interaction.settings.enabled,view.moments.settings.enabled];

test('好友默认主动联系和自动发圈，手动关和缺字段分别回读，不打开旧主动开关',()=>{
  const s=S.initial();
  S.apply(s,'rolePersona.save',{name:'演示人设',prompt:'在书店工作'});
  for(const values of [{name:'联系人'},{rolePersonaId:s.rolePersonas[0].id},{name:'手动关闭',outreachEnabled:false,momentsAutoEnabled:false}]){
    S.apply(s,'role.save',values);
    const r=s.roles.at(-1),expected=values.outreachEnabled??true;
    assert.deepEqual(flags(Panel.view(s,r.id)),[expected,expected]);assert.equal(r.proactive,false);
    assert.equal(Outreach.enabled(s,r.id),expected);assert.equal(Moments.view(s,r.id).settings.enabled,expected);
  }
  const [r]=s.roles;
  Outreach.saveRoleSettings(s,r.id,{enabled:false});Moments.saveRoleSettings(s,r.id,{enabled:false});
  delete r.outreachEnabled;delete r.momentsAutoEnabled;
  S.defaults(s);S.apply(s,'role.save',{id:r.id,bio:'改签名'});
  assert.deepEqual(flags(Panel.view(s,r.id)),[false,false]);
  assert.equal(Outreach.enabled(s,r.id),false);assert.equal(Moments.view(s,r.id).settings.enabled,false);
});

test('隔离 Chromium 从通讯录和人设创建好友，核对双开，保存关闭后刷新及重启仍双关',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE),{createApp}=require('../server.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'friend-defaults-')),password=require('node:crypto').randomUUID();
  const initialState=()=>{
    const s=S.initial();S.apply(s,'rolePersona.save',{name:'人设好友',prompt:'喜欢逛书店'});return s;
  };
  let app,browser,page,origin;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{await fs.rm(dir,{recursive:true,maxRetries:3});}
    }
  });
  const errors=[];
  t.mock.method(globalThis,'fetch',async()=>{throw Error('禁止访问上游');});
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const start=async first=>{
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState,mediaTimers:false,resetPassword:false,
      providerUrlAllowlist:[],fcm:{credentialFile:''},updates:{updateDir:''}});
    origin='http://127.0.0.1:'+(await app.listen()).port;
    page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(5500);page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const res=await page.request.post(origin+(first?'/api/setup':'/api/login'),{headers:{Origin:origin},data:{displayName:'测试',password}});
    assert.equal(res.status(),200);
    await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
    await page.goto(origin);await page.locator('#view[data-route=chats]').waitFor();
  };
  const loc=selector=>page.locator('#view '+selector);
  const click=selector=>loc(selector).click();
  const read=async id=>flags(await (await page.request.get(origin+'/api/engine/life?roleId='+id)).json());
  async function check(id,expected,disable=false){
    await page.evaluate(id=>Pipi.showView('chat-info',id),id);
    await click('[data-action=open-role-config]');
    await loc('[data-life-field=wechatId]').waitFor({state:'attached'});
    assert.deepEqual(await read(id),[expected,expected]);
    for(const category of ['interaction','moments']){
      const panel=loc('[data-life-panel='+category+']'),toggle=panel.locator('[data-life-field=enabled]');
      await click('[data-life-category='+category+']');
      await toggle.waitFor();assert.equal(await toggle.isChecked(),expected);
      if(disable){await toggle.click();assert.equal(await toggle.isChecked(),false);}
    }
    if(disable){
      const saved=page.waitForResponse(r=>r.url().endsWith('/api/engine/life')&&r.request().method()==='POST');
      await click('[data-life-action=saveAll]');
      const response=await saved;assert.equal(response.status(),200);
      assert.deepEqual(response.request().postDataJSON().sections,{interaction:{enabled:false},moments:{enabled:false}});
      assert.deepEqual(await read(id),[false,false]);
    }
  }
  await start(true);
  await click('[data-nav=contacts]');await click('[data-action=new-friends]');await click('[data-action=add-role]');
  for(const key of ['outreachEnabled','momentsAutoEnabled'])assert.ok(await page.locator('#overlay [name='+key+']').isChecked());
  await page.locator('#overlay [name=name]').fill('通讯录好友');await page.locator('#overlay .modal-submit').click();
  await page.waitForFunction(()=>Pipi.getState().roles.length===1);
  await page.locator('#overlay .modal-submit').waitFor({state:'hidden'});
  await page.evaluate(()=>Pipi.showView('discover'));await click('[data-action=role-personas]');
  await click('[data-rp-action=detail]');await click('[data-rp-action=make-friend]');
  await page.locator('#alert-confirm').waitFor();await page.locator('#overlay .alert-actions [data-close]').click();
  await page.evaluate(()=>Pipi.afterOverlayBack());
  const [contact,persona]=await page.evaluate(()=>Pipi.getState().roles.map(({id,name,outreachEnabled,momentsAutoEnabled})=>({id,name,outreachEnabled,momentsAutoEnabled})));
  assert.deepEqual([contact.name,persona.name],['通讯录好友','人设好友']);
  for(const item of [contact,persona])assert.deepEqual([item.outreachEnabled,item.momentsAutoEnabled],[true,true]);
  await check(contact.id,true);await check(persona.id,true,true);
  await page.reload();await page.waitForFunction(()=>!!window.Pipi?.getState()?.roles?.length);
  await check(persona.id,false);
  await page.close();await app.close();app=null;
  await start(false);await check(persona.id,false);await check(contact.id,true);
  assert.deepEqual(errors,[]);
});
