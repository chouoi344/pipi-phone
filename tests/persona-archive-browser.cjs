// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const baseUrl='https://isolated.example/v1';
function seed(){
  const s=sampleState(),ai=Models.sanitize(s.settings.ai);
  for(const m of require('../lib/engine/registry.cjs').modules)
    if(m.settings.some(item=>item.key==='enabled'))s.settings.modules[m.id]={enabled:false};
  ai.sources.push({id:'fixture',name:'演示渠道',baseUrl,key:'mock-only',kind:'chat'},
    {id:'voice',name:'演示语音',baseUrl,key:'mock-only',kind:'tts'});
  for(const id of ['main','special','speech'])ai.models.push({id,sourceId:id==='speech'?'voice':'fixture',kind:id==='speech'?'tts':'chat',model:id+'-demo',capabilities:id==='speech'?[]:['text']});
  Object.assign(ai.assign,{chat:'main',chatSelections:['main'],tts:'speech'});
  Models.save(s,ai);
  S.apply(s,'worldbook.save',{name:'临江书店',scope:'roles',roleIds:[]});
  const now=new Date().toISOString();
  s.voiceWarehouse=[{id:'voice-fixture',sourceId:'voice',sourceName:'演示语音',voiceId:'demo1',name:'晴雪',favorite:false,createdAt:now,updatedAt:now}];
  S.apply(s,'rolePersona.save',{name:'小满',appearancePrompt:'旧卡外貌',prompt:'你住在书店楼上，周末会在门口摆一张小桌子，邀路过的人喝茶、聊聊最近读完的书。'});
  S.apply(s,'rolePersona.save',{name:'长名字测试林晓雪的角色设定档案与备用名字',prompt:'第二份纯文本设定'});
  return s;
}
test('好友配置三皮肤分离绑卡资料与手写资料，照片和朋友圈跨页保存互不覆盖',async t=>{
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'friend-config-'));
  const errors=[],posts=[];
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^friend-config-\w{6}$/);
        await fs.rm(dir,{recursive:true,maxRetries:3});
        await assert.rejects(fs.access(dir),{code:'ENOENT'});
      }
    }
  });
  t.mock.method(globalThis,'fetch',async()=>{errors.push('unexpected external fetch');return {ok:false};});
  const s=seed(),refs=['a','b','c'].map(c=>'/api/media/'+c.repeat(64)+'.png');
  s.settings.modules.voice={enabled:true};
  s.settings.modules.actions={allowImages:true};
  s.settings.modules.selfie={enabled:true,autoMomentsPhoto:true};
  const png=await require('sharp')({create:{width:96,height:96,channels:3,background:'#629a8d'}}).png().toBuffer();
  const avatar=require('../lib/media-store.cjs').saveImage(dir,'data:image/png;base64,'+png.toString('base64'));
  S.apply(s,'rolePersona.save',{name:'海风',avatar,prompt:'卡片正文',city:'宁波',voiceId:'card-voice',triViews:refs,appearancePrompt:'短发'});
  for(const bound of [false,true])S.apply(s,'role.save',{name:bound?'已绑定':'老朋友',remark:bound?'海风同学':'',rolePersonaId:bound?s.rolePersonas.at(-1).id:'',
    prompt:'原手写人设',city:'苏州',region:'江南',voiceId:'old-voice',appearancePrompt:'长发',faceReferences:[refs[1]],bodyReferences:[refs[0]]});
  // A previous build may have left per-contact choices in the stored role.
  s.roles.at(-2).actionPermissions={send_redpacket:'deny',send_transfer:'request',like_moment:'auto',comment_moment:'deny'};
  const ids=s.roles.slice(-2).map(r=>r.id);
  S.apply(s,'worldbook.save',{id:s.worldbooks[0].id,roleIds:ids});
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>s,mediaTimers:false,resetPassword:false,
    fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[baseUrl]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin||/^\/api\/(chat$|engine\/(voices|models\/test))/.test(url.pathname)){
      errors.push(url.pathname);return route.abort();
    }
    if(req.method()==='POST'&&url.pathname==='/api/engine/life')posts.push(req.postDataJSON());
    return route.continue();
  });
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'好友验收',password:'Test-only-143-abc'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  await page.goto(origin);await page.locator('#view[data-route=chats]').waitFor();
  const loc=sel=>page.locator('#view '+sel),basic=loc('[data-life-panel=basic]');
  const state=async()=>await (await page.request.get(origin+'/api/state')).json();
  const original=await state();
  const kept=r=>[r.rolePersonaId,r.prompt,r.voiceId,r.city,r.region,r.appearancePrompt,r.faceReferences,r.bodyReferences];
  assert.deepEqual(ids.map(id=>S.role(original,id).voiceId),['old-voice','card-voice']);
  for(const [skin,width,height] of [['classic',320,640],['moon',390,844],['waterdrop',1280,900]]){
    await page.setViewportSize({width,height});
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
    for(const roleId of ids){
      await page.evaluate(id=>Pipi.showView('contact-settings',id),roleId);
      await loc('[data-action=contact-permissions]').click();
      await loc('[data-action=permission-onlyChat]').waitFor();
      assert.deepEqual(await loc('[role=switch]').evaluateAll(rows=>rows.map(el=>el.dataset.action)),
        ['permission-onlyChat','permission-hideMyMoments','permission-hideTheirMoments','toggle-block']);
      assert.equal(await loc('[data-friend-action],input[name=friendMode]').count(),0);
      assert.doesNotMatch(await loc('.content').innerText(),/互动权限|明确要求才做|允许自主/);
      await page.evaluate(id=>Pipi.showView('chat-info',id),roleId);
      await loc('[data-action=open-role-config]').click();
      await basic.locator('[data-life-field=wechatId]').waitFor();
      const bound=roleId===ids[1],edits={};
      assert.equal(await basic.locator('[data-pick-image=avatar]').count(),Number(!bound));
      assert.equal(await basic.locator('[data-pick-image=cover]').count(),1);
      assert.doesNotMatch(await basic.innerText(),/关联世界书|允许生图/);
      if(bound){
        assert.equal(await basic.locator('[data-life-field=name],[data-basic-image=avatar],.lb-avatar-camera').count(),0);
        assert.ok(await basic.locator('.lb-bound-identity strong').isVisible());
        assert.equal(await basic.locator('.lb-bound-identity strong').innerText(),S.role(original,roleId).name);
        assert.match(await basic.innerText(),/当前人设卡：海风 ›/);
        assert.equal(await basic.locator('[data-edit-persona]').count(),1);
        assert.equal(await basic.locator('.lb-image-avatar img').getAttribute('src'),avatar);
        if(process.env.PIPI_FRIEND_SHOTS)await page.locator('.phone-shell').screenshot({path:path.join(process.env.PIPI_FRIEND_SHOTS,skin+'-bound.png')});
        edits.wechatId='id_'+skin;
        await basic.locator('[data-life-field=wechatId]').fill(edits.wechatId);
      }else{
        edits.name='手写'+skin;
        await basic.locator('[data-life-field=name]').fill(edits.name);
        if(skin==='classic'){
          const chooser=page.waitForEvent('filechooser');await basic.locator('[data-pick-image=avatar]').click();
          await (await chooser).setFiles({name:'test.png',mimeType:'image/png',buffer:png});
          await page.locator('.life-crop-dialog [data-crop-confirm]').click();
          await basic.locator('.lb-image-avatar img').waitFor();
          edits.avatar=await basic.locator('.lb-image-avatar img').getAttribute('src');assert.match(edits.avatar,/^\/api\/media\//);
        }
      }
      assert.deepEqual(await basic.locator('.pt-group-title').allTextContents(),['基础资料','语音与天气','签名与拍一拍']);
      assert.equal(await loc('[data-friend-action],input[name=friendMode]').count(),0);
      assert.doesNotMatch(await basic.innerText(),/互动权限|明确要求才做|允许自主/);
      assert.deepEqual(await loc('[data-life-category] span').allTextContents(),['基础配置','日程','主动信息','记忆','表情包','照片','衣柜','朋友圈']);
      assert.equal(await loc('[data-life-root]').locator('[data-basic-persona],[data-basic-voice],#lb-city,[data-life-field=city],.life-photo-references,[data-ref-upload],[data-ref-menu]').count(),0);
      assert.doesNotMatch(await basic.innerText(),/角色人设|选择音色|语音合成模型|所在城市|人物参考图/);
      assert.deepEqual(await basic.locator('.lb-voice-toggle span').allTextContents(),['启用语音','获取天气']);
      assert.deepEqual(await basic.locator('[data-life-field]').evaluateAll(els=>els.map(el=>el.dataset.lifeField)),
        [...(bound?[]:['name']),'wechatId','weatherEnabled','bio','patText']);
      assert.equal(await basic.locator('[data-edit-pat]').count(),0);
      assert.equal(await basic.locator('[data-pat-preview]').textContent(),'我拍了拍“'+(bound?'海风同学':edits.name)+'”');
      assert.ok(await basic.locator('.pt-settings-group').evaluateAll(groups=>groups.every(g=>{
        const controls=g.querySelector('input,textarea');
        return controls&&g.scrollWidth<=g.clientWidth+1&&parseFloat(getComputedStyle(g).borderRadius)>0;
      })));
      await loc('[data-life-category=photo]').click();
      await loc('.life-album').waitFor();
      assert.equal(await loc('.life-photo-permissions input').count(),1);
      assert.equal(await loc('[data-image-perm-note]').innerText(),'开启后支持聊天生图/自拍，已上传脸部参考图时自动锁脸。');
      const imageSwitch=loc('[data-role-image-toggle]'),momentsSwitch=loc('[data-role-moments-photo-toggle]');
      assert.equal(await imageSwitch.count(),1);assert.equal(await momentsSwitch.count(),1);
      assert.equal(await loc('[data-life-panel=moments] [data-role-moments-photo-toggle]').count(),1);
      assert.equal(await loc('[data-life-panel=photo] [data-role-image-toggle]').count(),1);
      if(!await imageSwitch.isChecked())await imageSwitch.click();
      await loc('[data-life-category=moments]').click();
      assert.match(await loc('[data-life-panel=moments]').innerText(),/发朋友圈时自动配图/);
      await momentsSwitch.click();const photo=await momentsSwitch.isChecked();
      await loc('[data-life-category=photo]').click();
      const image=skin==='moon';
      if(!image)await imageSwitch.click();
      assert.equal(await momentsSwitch.isDisabled(),!image);
      await loc('[data-life-category=basic]').click();
      const switches=basic.locator('[role=switch]');
      assert.equal(await switches.count(),2);
      for(const toggle of await switches.all())await toggle.click();
      const [voice,weather]=await switches.evaluateAll(els=>els.map(el=>el.checked));
      if(process.env.PIPI_FRIEND_SHOTS&&roleId===ids[0]){
        await basic.locator('.pt-friend-voice').evaluate(el=>el.scrollIntoView({block:'center'}));
        await page.locator('.phone-shell').screenshot({path:path.join(process.env.PIPI_FRIEND_SHOTS,skin+'.png')});
      }
      await loc('[data-life-category='+({classic:'photo',moon:'moments',waterdrop:'basic'})[skin]+']').click();
      const saved=page.waitForResponse(r=>r.url()===origin+'/api/engine/life'&&r.request().method()==='POST');
      await loc('[data-life-action=saveAll]').click();
      assert.equal((await saved).status(),200);
      assert.deepEqual(posts.splice(0),[{roleId,action:'saveConfiguration',sections:{
        basic:{...edits,imageMode:image?'on':'off',momentsPhotoMode:photo?'on':'off',voiceMode:voice?'on':'off'},schedule:{weatherEnabled:weather}}}]);
      await page.waitForFunction(id=>!PipiLife.hasUnsavedDraft(id),roleId);
      const after=await state(),role=S.role(after,roleId);
      assert.deepEqual(kept(role),kept(S.role(original,roleId)));
      assert.deepEqual(after.worldbooks[0].roleIds,ids);
      if(bound)assert.deepEqual([role.name,role.avatar,role.wechatId],[S.role(original,roleId).name,avatar,edits.wechatId]);
      else{assert.equal(role.name,edits.name);assert.ok(role.avatar);if(edits.avatar)assert.equal(role.avatar,edits.avatar);}
      assert.equal(role.momentsPhotoMode,photo?'on':'off');
      assert.deepEqual(after.rolePersonas,original.rolePersonas);
      if(skin==='waterdrop'&&bound){
        const saveOnly=async(key,mode)=>{
          const saved=page.waitForResponse(r=>r.url()===origin+'/api/engine/life'&&r.request().method()==='POST');
          await loc('[data-life-action=saveAll]').click();assert.equal((await saved).status(),200);
          await page.waitForFunction(id=>!PipiLife.hasUnsavedDraft(id),roleId);
          assert.deepEqual(posts.splice(0),[{roleId,action:'saveConfiguration',sections:{basic:{[key]:mode}}}]);
          return S.role(await state(),roleId);
        };
        await loc('[data-life-category=photo]').click();await imageSwitch.click();
        assert.equal((await saveOnly('imageMode','on')).momentsPhotoMode,role.momentsPhotoMode);
        await loc('[data-life-category=moments]').click();assert.equal(await momentsSwitch.isChecked(),photo);
        await momentsSwitch.click();assert.equal((await saveOnly('momentsPhotoMode',photo?'off':'on')).imageMode,'on');
        await loc('[data-life-category=photo]').click();await imageSwitch.click();
        assert.equal((await saveOnly('imageMode','off')).momentsPhotoMode,photo?'off':'on');
      }
      const view=await (await page.request.get(origin+'/api/engine/life?roleId='+roleId)).json();
      await loc('[data-life-category=basic]').click();
      assert.deepEqual([view.imageAvailability.friendEnabled,view.voiceAvailability.friendEnabled,view.schedule.settings.weatherEnabled],[image,voice,weather]);
    }
    console.log('PASS',skin,width,'old + bound');
  }
  assert.deepEqual(errors,[]);
});

async function archiveFixture(t){
  const root=await fs.realpath(process.env.PIPI_VALIDATION_DIR||os.tmpdir());
  const dir=await fs.mkdtemp(path.join(root,'persona-check-'));
  const errors=[],previewCalls=[],voiceCalls=[];
  let app,browser,page;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{
        assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^persona-check-\w{6}$/);
        await fs.rm(dir,{recursive:true,maxRetries:3});
        await assert.rejects(fs.access(dir),{code:'ENOENT'});console.log('Removed',dir);
      }
    }
  });
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const ai=require('../lib/providers.cjs');
  t.mock.method(ai,'listSpeechVoices',async()=>{voiceCalls.push(1);return {modelId:'speech',voices:[{voice_id:'demo1',name:'晴雪'},{voice_id:'demo2',name:'南风'}]};});
  t.mock.method(ai,'speak',async(_,text,{voice})=>{
    previewCalls.push([text,voice]);
    return 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
  });
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:seed,mediaTimers:false,resetPassword:false,
    fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[baseUrl]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin||/^\/api\/(chat$|engine\/models\/test)/.test(url.pathname)){
      errors.push('unexpected '+url.pathname);return route.abort();
    }
    return route.continue();
  });
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Test-only-143-abc'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const loc=s=>page.locator(s),click=s=>loc(s).first().click(),screen=id=>loc('#view[data-route="'+id+'"]').waitFor();
  const cmd=action=>click('#view [data-rp-action="'+action+'"]'),tab=name=>click('#view .rp-segment [data-tab="'+name+'"]');
  const noSheet=async()=>{await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);await page.evaluate(()=>Pipi.afterOverlayBack());};
  const escape=async()=>{await page.keyboard.press('Escape');await noSheet();};
  const saveSheet=async()=>{await click('#overlay > .page-editor .modal-submit');await noSheet();};
  const show=async name=>{await page.evaluate(name=>Pipi.showView(name),name);await screen(name);};
  const shot=async name=>{
    if(process.env.PIPI_PERSONA_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_PERSONA_SHOTS,'persona2-'+name+'.png'),animations:'disabled'});
  };
  const checkSheet=async(title)=>{
    const sheet=loc('#overlay > .page-editor');
    await sheet.waitFor();
    assert.equal(await sheet.getAttribute('aria-label'),title);
    assert.equal(await sheet.locator('.modal-close:visible').count(),title==='选择音色'?1:0);
    assert.ok(await sheet.evaluate(el=>{
      const r=el.getBoundingClientRect(),frame=document.querySelector('.phone-shell').getBoundingClientRect();
      return r.left>=frame.left-1&&r.right<=frame.right+1&&r.bottom<=frame.bottom+1&&r.top>frame.top+5;
    }),title);
  };
  const outside=async()=>{
    const sheet=loc('#overlay > [role=dialog]');
    await sheet.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})));});
    const box=await sheet.boundingBox();
    await page.touchscreen.tap(box.x+box.width/2,box.y-26);await noSheet();
  };
  const choose=async(run,name,buffer,mimeType='image/png')=>{
    const pending=page.waitForEvent('filechooser');
    await run();await (await pending).setFiles({name,mimeType,buffer});
  };
  const png=async color=>Buffer.from(await page.evaluate(color=>{
    const canvas=document.createElement('canvas');canvas.width=96;canvas.height=128;
    const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,96,128);
    return canvas.toDataURL().split(',')[1];
  },color),'base64');
  return {browser,dir,page,origin,errors,previewCalls,voiceCalls,loc,click,screen,cmd,tab,noSheet,escape,saveSheet,show,shot,checkSheet,outside,choose,png};
}

test('好友配置拍一拍同页预览、清空、草稿保护、主按钮保存与重载',async t=>{
  const {page,origin,loc,screen,noSheet,shot,errors}=await archiveFixture(t);
  await page.goto(origin);await screen('chats');
  const id=await page.evaluate(()=>Pipi.getState().roles[0].id);
  const card=loc('#view .pt-habits'),input=card.locator('[data-life-field=patText]');
  const preview=card.locator('[data-pat-preview]'),clear=card.locator('[data-clear-pat]');
  const dirty=()=>page.evaluate(id=>PipiLife.hasUnsavedDraft(id),id);
  const saved=async()=>S.role(await (await page.request.get(origin+'/api/state')).json(),id).patText||'';
  const open=async()=>{
    if(!await loc('#view[data-route=role-config]').count())await page.evaluate(id=>Pipi.showView('role-config',id),id);
    await input.waitFor();
  };
  const save=async suffix=>{
    await loc('#view [data-life-action=saveAll]').click();
    await page.waitForFunction(id=>!PipiLife.hasUnsavedDraft(id),id);
    assert.equal(await saved(),suffix);
    await page.reload();await loc('#view[data-route]').waitFor();await open();
    assert.equal(await input.inputValue(),suffix);
    assert.equal(await clear.isVisible(),!!suffix);
  };
  await open();
  for(const skin of ['classic','moon','waterdrop'])for(const width of [360,390]){
    await page.setViewportSize({width,height:width===360?800:844});
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
    const name=loc('#view [data-life-field=name]');
    await name.fill('哥哥');
    assert.equal(await preview.innerText(),'我拍了拍“哥哥”');
    assert.equal(await card.locator('.lb-pat-help').innerText(),'双击 TA 头像拍一拍时显示，留空则仅显示“我拍了拍‘哥哥’”。');
    assert.equal(await input.getAttribute('maxlength'),'100');
    assert.equal(await input.getAttribute('placeholder'),'如：的肩膀、的小脑袋（选填）');
    assert.equal(await clear.isVisible(),false);
    await input.fill('x'.repeat(101));
    assert.equal((await input.inputValue()).length,100);
    assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await input.fill('并笑了笑');
    assert.equal(await preview.innerText(),'我拍了拍“哥哥”并笑了笑');
    await input.evaluate(el=>{
      el.value='肩膀';el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'肩膀'}));
    });
    assert.equal(await preview.innerText(),'我拍了拍“哥哥”的肩膀');
    await name.fill('小满');assert.equal(await preview.innerText(),'我拍了拍“小满”的肩膀');
    await name.fill('哥哥');
    await input.blur();
    await card.evaluate(el=>el.scrollIntoView({block:'center'}));
    assert.ok(await card.evaluate(el=>{
      const box=el.querySelector('.lb-pat-input input'),bio=el.querySelector('textarea');
      const button=el.querySelector('button'),circle=button.firstElementChild;
      return box.offsetWidth===bio.offsetWidth&&getComputedStyle(box).borderRadius===getComputedStyle(bio).borderRadius
        &&parseFloat(getComputedStyle(box).paddingRight)>=button.offsetWidth&&button.offsetWidth>=44&&button.offsetHeight>=44
        &&circle.offsetWidth===18&&circle.offsetHeight===18&&el.scrollWidth<=el.clientWidth+1
        &&el.querySelector('.lb-pat-help').offsetHeight<=18;
    }));
    await shot('pat-'+skin+'-'+width);
    await clear.tap();
    assert.equal(await input.inputValue(),'');
    assert.equal(await input.evaluate(el=>el===document.activeElement),true);
    assert.equal(await clear.isVisible(),false);
    assert.equal(await preview.innerText(),'我拍了拍“哥哥”');
    await shot('pat-empty-'+skin+'-'+width);
    await input.fill('临时后缀');assert.equal(await dirty(),true);
    await page.goBack();
    const alert=loc('#overlay > .alert-dialog');
    await alert.getByText('继续编辑',{exact:true}).click();await noSheet();
    assert.equal(await input.inputValue(),'临时后缀');assert.equal(await saved(),'');
    await page.goBack();await alert.getByText('放弃并离开',{exact:true}).click();await noSheet();
    await screen('chats');await open();
    assert.equal(await input.inputValue(),'');assert.equal(await dirty(),false);
    await name.fill('哥哥');await input.fill('肩膀');await save('肩膀');
    assert.equal(await preview.innerText(),'我拍了拍“哥哥”的肩膀');
    await clear.tap();assert.equal(await dirty(),true);assert.equal(await saved(),'肩膀');
    await save('');
    console.log('PASS pat',skin,width);
  }
  assert.deepEqual(errors,[]);
});

test('个人信息拍一拍返回保护、放弃和完成',async t=>{
  const {page,origin,loc,click,screen,noSheet,saveSheet,errors}=await archiveFixture(t);
  await page.goto(origin);await screen('chats');
  await page.evaluate(()=>Pipi.showView('profile'));
  await screen('profile');
  const entry=loc('#view [data-action=profile-pat]');
  const input=loc('#overlay > .page-editor [name=patText]');
  const alert=loc('#overlay > .alert-dialog');
  const saved=async()=>{
    const state=await (await page.request.get(origin+'/api/state')).json();
    return state.profile.patText||'';
  };
  let original=await saved();
  for(const skin of ['classic','moon','waterdrop'])for(const width of [360,390]){
    await page.setViewportSize({width,height:width===360?800:844});
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
    await entry.click();assert.equal(await input.inputValue(),original);
    await page.goBack();await noSheet();
    await entry.click();await input.fill('临时修改');await input.fill(original);
    await click('#overlay .modal-close');await noSheet();
    const suffix=width===360?'的肩膀':'的小脑袋';
    await entry.click();await input.fill(suffix);
    const gesture=()=>page.evaluate(()=>{
      PipiPageState.back('start');PipiPageState.back('progress',0.7);PipiPageState.back('commit');
    });
    for(const leave of [()=>click('#overlay .modal-close'),()=>page.goBack(),gesture]){
      await leave();await alert.waitFor();
      assert.equal(await alert.locator('#alert-confirm').innerText(),'放弃修改');
      await alert.getByText('继续编辑',{exact:true}).click();
      await page.evaluate(()=>Pipi.afterOverlayBack());
      assert.equal(await input.inputValue(),suffix);
    }
    await page.goBack();await alert.locator('#alert-confirm').click();await noSheet();
    assert.equal(await saved(),original);
    await entry.click();assert.equal(await input.inputValue(),original);
    await input.fill(suffix);await saveSheet();
    assert.ok((await entry.innerText()).includes(suffix));
    assert.equal(await saved(),suffix);
    original=suffix;
  }
  assert.deepEqual(errors,[]);
});

test('人设档案显示停用期间实际使用的模型，启用后恢复原选择',async t=>{
  const {page,origin,errors,loc,click,screen,cmd,tab,noSheet,show,shot}=await archiveFixture(t);
  await page.goto(origin);await screen('chats');
  const id=await page.evaluate(async()=>{
    const id=Pipi.getState().rolePersonas.find(p=>p.name==='小满').id;
    await Pipi.act('rolePersona.save',{id,modelId:'special',syncFriends:true});
    return id;
  });
  const toggle=async enabled=>{
    await show('providers');
    if(!await loc('#view [data-card-model-enabled=special]').isVisible())await click('#view [data-provider-toggle=fixture]');
    await click('#view [data-card-model-enabled=special]');
    await page.waitForFunction(enabled=>Pipi.getState().settings.ai.models.find(m=>m.id==='special').enabled===enabled,enabled);
  };
  const open=async()=>{
    await page.evaluate(id=>Pipi.showView('role-persona-detail',id),id);
    await screen('role-persona-detail');await tab('voice');
    return loc('#view [data-rp-action=model] .rp-value').innerText();
  };
  await toggle(false);
  assert.equal(await open(),'暂用 main-demo');
  await loc('#toast.visible').waitFor({state:'detached'});
  for(const skin of ['classic','moon','waterdrop']){
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    await cmd('model');
    const selected=loc('#overlay [name=persona-model]:checked');
    assert.equal(await selected.inputValue(),'special');
    assert.match(await loc('#overlay .assignment-option.is-selected').innerText(),/暂用 main-demo，启用后自动恢复/);
    await shot('paused-'+skin);
    await selected.click();await noSheet();
    assert.ok(await loc('#view .rp-save').isDisabled());
  }
  await toggle(true);
  assert.equal(await open(),'special-demo');
  await loc('#toast.visible').waitFor({state:'detached'});
  await shot('resumed');
  assert.deepEqual(errors,[]);
});

test('人设档案轻巧宫格、形象参考和音色在三皮肤双视口中即选即回填',async t=>{
  const {page,origin,errors,previewCalls,voiceCalls,loc,noSheet,escape,saveSheet,shot,outside}=await archiveFixture(t);
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  const tap=selector=>loc(selector).first().tap();
  const cmd=name=>tap('#view [data-rp-action='+name+']');
  const tab=name=>tap('#view [data-tab='+name+']');
  const field=loc('#overlay [name=city]');
  const pick=async city=>{
    await tap('#overlay [name=region][value="'+city+'"]');await noSheet();
    assert.equal(await loc('#view [data-rp-action=city] .rp-value').innerText(),city||'未设置');
  };
  const fits=async selector=>assert.deepEqual(await loc(selector).evaluateAll(nodes=>nodes.filter(el=>{
    const rect=el.getBoundingClientRect();
    return rect.left<0||rect.right>innerWidth+1||el.scrollWidth>el.clientWidth+1;
  }).map(el=>el.outerHTML.slice(0,80))),[]);
  await page.goto(origin);await loc('#view[data-route=chats]').waitFor();
  const id=await page.evaluate(()=>Pipi.getState().rolePersonas.find(p=>p.name==='小满').id);
  await page.evaluate(id=>Pipi.showView('role-persona-detail',id),id);
  for(const skin of ['classic','moon','waterdrop'])for(const [width,height] of [[360,800],[390,844]]){
    const key=skin+'-'+width;
    await page.setViewportSize({width,height});
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
    await tab('visual');
    assert.equal(await loc('#view .rp-tile').count(),6);
    assert.doesNotMatch(await loc('#view .rp-pane').innerText(),/外貌/);
    await fits('#view .rp-gallery,#view .rp-tile');
    assert.ok(await loc('.rp-ref-note').evaluateAll(nodes=>nodes.every(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1)),key);
    await shot(key+'-gallery');
    await tab('voice');
    assert.doesNotMatch(await loc('#view .rp-pane').innerText(),/试听/);
    const arrows=await loc('#view .rp-row .icon').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().right));
    assert.equal(arrows.length,2);assert.equal(arrows[0],arrows[1]);
    await shot(key+'-model');
    const count=voiceCalls.length;
    for(const enabled of [false,true]){
      await page.evaluate(enabled=>{
        const s=Pipi.getState();s.voiceAvailability.modelReady=false;
        s.settings.ai.models.find(m=>m.kind==='tts').enabled=enabled;
      },enabled);
      await cmd('voice');
      await loc('#overlay [value=demo1]').waitFor();
      assert.equal(await loc('#overlay .rp-voice-manage').innerText(),'管理仓库');
      assert.equal(await loc('#overlay .rp-voice-row strong').last().innerText(),'晴雪');
      await escape();
    }
    assert.equal(voiceCalls.length,count);
    await page.evaluate(()=>{Pipi.getState().voiceAvailability.modelReady=true;});
    await cmd('voice');await loc('#overlay [value=demo1]').waitFor();
    assert.equal(previewCalls.length,0);
    await shot(key+'-voice');
    await tap('#overlay [data-rp-pick-id] strong');await noSheet();
    assert.equal(await loc('#view [data-rp-action=voice] .rp-value').innerText(),'晴雪');
    await tab('setting');await cmd('city');
    assert.equal(await loc('#overlay .modal-submit').count(),0);
    assert.deepEqual(await loc('.rp-city-grid button').allTextContents(),['北京','上海','广州','深圳','杭州','成都','重庆','武汉','南京','香港','台北','东京','首尔','纽约','伦敦']);
    assert.equal(await loc('#overlay [name=region][aria-pressed=true]').getAttribute('value'),'');
    await fits('.rp-city-sheet,.rp-city-search input,.rp-city-results,.rp-city-results *');
    await pick('杭州');await cmd('city');
    assert.equal(await loc('.rp-city-grid [aria-pressed=true]').innerText(),'杭州');
    await shot(key+'-grid');await pick('纽约');await cmd('city');
    await field.fill('东京');assert.equal(await loc('.rp-city-custom').count(),0);
    assert.match(await loc('.rp-city-card').innerText(),/东京\s*日本/);
    await field.fill('大理');assert.match(await loc('.rp-city-card').innerText(),/大理\s*云南/);
    await field.fill('bj');assert.equal(await loc('.rp-city-card button').first().getAttribute('value'),'北京');
    await field.fill('加拿大');assert.match(await loc('.rp-city-card').innerText(),/温哥华/);
    await field.fill('云南');assert.match(await loc('.rp-city-card').innerText(),/丽江/);
    await tap('.rp-city-search button');assert.equal(await field.inputValue(),'');
    await field.fill('A'.repeat(31));assert.equal((await field.inputValue()).length,30);
    await fits('.rp-city-custom,.rp-city-custom span,.rp-city-custom strong');
    await field.fill('  临空市  ');
    assert.match(await loc('.rp-city-results > :first-child').innerText(),/使用自定义地区：「临空市」/);
    await shot(key+'-custom');
    await page.setViewportSize({width,height:420});
    await page.evaluate(()=>{document.documentElement.dataset.pipiSoftKeyboard='true';});
    await fits('.rp-city-sheet,.rp-city-custom,.rp-city-custom *');
    await page.waitForFunction(()=>document.querySelector('.rp-city-custom')?.getBoundingClientRect().bottom<=innerHeight);
    await shot(key+'-keyboard');
    if(width===360)await pick('临空市');
    else {await field.press('Enter');await noSheet();}
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{delete document.documentElement.dataset.pipiSoftKeyboard;});
    await cmd('city');
    assert.match(await loc('.rp-city-card').innerText(),/当前已选：临空市/);
    await shot(key+'-selected');
    await field.fill('不要保存');await outside();
    assert.equal(await loc('#view [data-rp-action=city] .rp-value').innerText(),'临空市');
    if(key!=='waterdrop-390'){await cmd('city');await pick('');}
    assert.deepEqual(errors,[]);console.log('PASS',key);
  }
  await cmd('link-friend');await tap('#overlay [name=roleIds]');await saveSheet();
  const verify=async city=>{
    const s=await (await page.request.get(origin+'/api/state')).json();
    const p=s.rolePersonas.find(p=>p.id===id),r=s.roles.find(r=>r.rolePersonaId===id);
    const {schedule}=await (await page.request.get(origin+'/api/engine/life?roleId='+r.id)).json();
    assert.deepEqual([p.city,r.city,r.region,schedule.city],[city,city,city,city]);
    assert.equal(p.appearancePrompt,'旧卡外貌');assert.equal(r.appearancePrompt,p.appearancePrompt);
  };
  await verify('临空市');
  for(const city of ['东京','大理','临空市']){
    await cmd('city');await field.fill(city);await pick(city);
    await cmd('save');
    await page.waitForFunction(()=>document.querySelector('#view .rp-save:disabled')&&!PipiPersonas.busy());
    assert.equal(await loc('#overlay > *').count(),0);
    await verify(city);
  }
  assert.equal(await loc('#view [data-rp-action=make-friend]').count(),0);
  const saved=await (await page.request.get(origin+'/api/state')).json();
  const bound=saved.roles.filter(r=>r.rolePersonaId===id);
  assert.equal(bound.length,1);
  for(const r of bound){
    const {schedule}=await (await page.request.get(origin+'/api/engine/life?roleId='+r.id)).json();
    assert.deepEqual([r.city,r.region,schedule.city,r.appearancePrompt],['临空市','临空市','临空市','旧卡外貌']);
  }
  assert.deepEqual(previewCalls,[]);assert.deepEqual(errors,[]);
});

test('两组形象参考在三皮肤双视口可管理主图、紧凑前移并同步到好友',async t=>{
  const {page,origin,errors,loc,click,cmd,tab,screen,shot,noSheet,choose,png}=await archiveFixture(t);
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  await page.goto(origin);await screen('chats');
  const photos=await Promise.all(['#065573','#9178c5','#30897c','#e1a93a','#bc5487','#d53e4f','#515880'].map(png));
  const id=await page.evaluate(async()=>{
    const s=Pipi.getState(),id=s.rolePersonas[0].id;
    await Pipi.act('rolePersona.bind',{id,changes:[{roleId:s.roles[0].id,expectedPersonaId:'',selected:true}]});
    Pipi.showView('role-persona-detail',id);
    return id;
  });
  const save=async()=>{
    await cmd('save');
    await page.waitForFunction(()=>document.querySelector('#view .rp-save')?.disabled&&!PipiPersonas.busy());
  };
  const groups=['faceReferences','bodyReferences'];
  for(const skin of ['classic','moon','waterdrop'])for(const [width,height] of [[360,800],[390,844]]){
    await page.setViewportSize({width,height});
    await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
    await tab('visual');
    assert.deepEqual(await loc('.rp-segment button').allTextContents(),['设定','形象参考','声音与模型']);
    assert.deepEqual(await loc('.rp-ref-count').allTextContents(),['0 / 3','0 / 3']);
    assert.deepEqual(await loc('.rp-tile').evaluateAll(nodes=>nodes.map(el=>el.ariaLabel)),['主脸（正脸）','侧脸 / 角度 2','侧脸 / 角度 3','全身正面','全身侧面','全身背面'].map(x=>'上传'+x));
    const expected={};
    for(const [g,key] of groups.entries()){
      const tile=i=>`#view .rp-tile[data-group="${key}"][data-index="${i}"]`;
      const sources=()=>loc(`#view [data-group="${key}"] img`).evaluateAll(nodes=>nodes.map(el=>el.getAttribute('src')));
      const upload=async(i,num)=>{
        await choose(()=>click(tile(i)),num+'.png',photos[num]);
        await loc(tile(i)+' img').waitFor();
      };
      for(let i=0;i<3;i++)await upload(i,3*g+i);
      const [a,b,c]=await sources();
      await click(tile(2));await loc('.rp-lightbox-img img').waitFor();
      await click('#overlay [data-primary]');await noSheet();
      assert.deepEqual(await sources(),[c,a,b]);
      await click(tile(0));assert.equal(await loc('#overlay [data-primary]').count(),0);
      await choose(()=>click('#overlay [data-change]'),'swap.png',photos[6]);await noSheet();
      await page.waitForFunction(([sel,old])=>document.querySelector(sel+' img')?.getAttribute('src')!==old,[tile(0),c]);
      assert.notEqual((await sources())[0],c);
      await click(tile(0));await click('#overlay [data-remove]');await noSheet();
      assert.deepEqual(await sources(),[a,b]);
      assert.equal(await loc(tile(0)+' .rp-tag').innerText(),'主图');
      await upload(2,3*g+2);
      expected[key]=[a,b,c];
      assert.deepEqual(await sources(),expected[key]);
    }
    assert.deepEqual(await loc('.rp-ref-count').allTextContents(),['3 / 3','3 / 3']);
    assert.equal(await loc('.rp-tag').count(),2);
    assert.ok(await page.evaluate(()=>{
      const el=document.querySelector('.rp-archive'),footer=document.querySelector('.rp-footer');
      el.scrollTop=el.scrollHeight;
      return el.scrollWidth<=el.clientWidth&&document.querySelector('.rp-ref-note:last-child').getBoundingClientRect().bottom<=footer.getBoundingClientRect().top+1&&
        [...footer.querySelectorAll('button')].every(b=>b.getBoundingClientRect().bottom<=innerHeight+1)&&
        [...el.querySelectorAll('.rp-tile')].every(b=>Math.abs(b.clientHeight/b.clientWidth-4/3)<0.03);
    }),skin+width);
    await loc('.toast.visible').waitFor({state:'hidden'});
    await shot(skin+'-'+width+'-filled');
    await save();
    const [card,friend]=await page.evaluate(id=>[Pipi.getState().rolePersonas.find(p=>p.id===id),Pipi.getState().roles[0]],id);
    for(const key of groups){
      assert.deepEqual(card[key],expected[key]);assert.deepEqual(friend[key],expected[key]);
      for(let i=0;i<3;i++){
        await click(`#view [data-group="${key}"][data-index="0"]`);await click('#overlay [data-remove]');await noSheet();
      }
    }
    await save();
    assert.deepEqual(await page.evaluate(()=>{const r=Pipi.getState().roles[0];return [r.faceReferences,r.bodyReferences];}),[[],[]]);
    console.log('PASS references',skin,width,height);
  }
  assert.deepEqual(errors,[]);
});

test('已绑定卡片只可管理原绑定，复制后独立保存，通讯录只能选择空闲副本',async t=>{
  const {page,origin,errors,loc,click,screen,cmd,saveSheet,show}=await archiveFixture(t);
  await page.goto(origin);await screen('chats');
  const before=await page.evaluate(()=>Pipi.getState());
  const card=before.rolePersonas.find(p=>p.name==='小满');
  const owner=before.roles[0];
  await show('role-personas');
  await click('[data-rp-action=bind][data-id="'+card.id+'"]');
  await click('#overlay input[type=radio][name=roleIds][value="'+owner.id+'"]');await saveSheet();
  await click('[data-rp-action=detail][data-id="'+card.id+'"]');await screen('role-persona-detail');
  assert.equal(await loc('[data-rp-action=make-friend]').count(),0);
  await cmd('link-friend');
  await loc('.rp-friend').first().waitFor();
  assert.deepEqual(await loc('#overlay [name=roleIds]').evaluateAll(nodes=>nodes.map(n=>n.value)),[owner.id,'']);
  await saveSheet();
  await click('#view .back-btn');await screen('role-personas');
  await click('[data-rp-action=menu][data-id="'+card.id+'"]');
  await page.getByText('复制人设',{exact:true}).click();await screen('role-persona-detail');
  await cmd('save');
  await page.waitForFunction(n=>Pipi.getState().rolePersonas.length===n+1&&!PipiPersonas.busy(),before.rolePersonas.length);
  const saved=await page.evaluate(()=>Pipi.getState()),copy=saved.rolePersonas.at(-1);
  assert.notEqual(copy.id,card.id);assert.equal(copy.prompt,card.prompt);
  assert.equal(saved.roles.length,before.roles.length);assert.equal(saved.roles[0].rolePersonaId,card.id);
  await show('new-friends');await click('#view [data-action=add-role]');await click('#overlay [data-pick-persona]');
  await loc('[data-preset="'+copy.id+'"]').waitFor();
  assert.equal(await loc('[data-preset="'+card.id+'"]').count(),0);
  assert.deepEqual(errors,[]);
});

test('三套皮肤的档案、仓库、真实媒体上传与建好友入口',async t=>{
  const {browser,dir,page,origin,errors,previewCalls,voiceCalls,loc,click,screen,cmd,tab,noSheet,escape,saveSheet,show,shot,checkSheet,outside,choose,png}=await archiveFixture(t);
  try{
    await page.goto(origin);await screen('chats');
    const photos=await Promise.all(['#bd9164','#627a9a','#8db39d','#cd9356','#b43167','#46c8eb','#7cd457'].map(png));
    for(const [skin,width,height] of [['classic',320,640],['moon',390,844],['waterdrop',1280,900]]){
      await page.setViewportSize({width,height});
      await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});PipiSkins.select(skin);},skin);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
      await show('me');await click('#view [data-action=role-personas]');await screen('role-personas');
      await shot(skin+'-list');
      await cmd('create-menu');assert.equal(await loc('#overlay .sheet-actions [data-close]').count(),0);await escape();
      await cmd('menu');await outside();
      const search=loc('#view #rp-search');await search.fill('小');
      const original=await search.elementHandle();await search.pressSequentially('满');
      assert.ok(await original.evaluate(input=>input===document.activeElement&&input.selectionStart===2));
      assert.equal(await loc('#view .rp-card').count(),1);
      assert.ok(await loc('#view .rp-card').evaluate(card=>{
        const r=card.getBoundingClientRect(),b=card.querySelector('.rp-card-menu').getBoundingClientRect();
        return b.top>=r.top&&b.top-r.top<17&&b.right<=r.right&&r.right-b.right<14;
      }));
      await search.fill('');await cmd('detail');await screen('role-persona-detail');
      await shot(skin+'-archive');
      assert.equal(await loc('#view .rp-segment button').count(),3);
      assert.equal(await loc('#view select,#view textarea,#view input').count(),0);
      assert.ok(await loc('#view .rp-save').isDisabled());
      const segment=loc('#view .rp-segment');
      await loc('#view .rp-archive').evaluate(el=>el.scrollTop=40);
      const top=(await segment.boundingBox()).y;
      for(const name of ['visual','voice','setting']){
        await tab(name);
        assert.ok(Math.abs((await segment.boundingBox()).y-top)<2,'tab position '+skin+' '+name);
      }
      await loc('#view .rp-archive').evaluate(el=>el.scrollTop=0);
      await cmd('name');await checkSheet('修改名字');await shot(skin+'-field');await escape();
      await cmd('books');await checkSheet('关联世界书');await click('#overlay [name=book]');await saveSheet();
      await cmd('city');await checkSheet('选择地区');await click('#overlay [value=杭州]');await noSheet();
      await cmd('write');await loc('#overlay .rp-writer').waitFor();
      const writing=loc('#overlay .rp-writer textarea');
      await writing.fill('今天在书店等你。'.repeat(70));
      await page.evaluate(()=>{document.documentElement.dataset.pipiSoftKeyboard='true';});
      await page.setViewportSize({width,height:Math.min(420,height)});
      await page.waitForFunction(()=>{
        const el=document.querySelector('#overlay .rp-writer textarea');
        return el?.clientHeight>=90&&el.getBoundingClientRect().bottom<=innerHeight;
      });
      await shot(skin+'-writing');
      await page.setViewportSize({width,height});await page.evaluate(()=>delete document.documentElement.dataset.pipiSoftKeyboard);
      await click('#overlay .modal-back');await noSheet();
      await tab('visual');
      await choose(()=>cmd('picture'),'front.png',photos[1]);
      await loc('#view .rp-tile img').first().waitFor();
      await shot(skin+'-gallery');
      await cmd('picture');await checkSheet('主脸（正脸）');await shot(skin+'-lightbox');await outside();
      await cmd('picture');await click('#overlay [data-remove]');await noSheet();
      assert.equal(await loc('#view .rp-tile img').count(),0);
      await tab('voice');await shot(skin+'-model');
      if(skin==='classic'){
        await page.evaluate(()=>{Pipi.getState().voiceAvailability.modelReady=false;});
        await cmd('voice');await checkSheet('选择音色');
        await loc('#overlay [value=demo1]').waitFor();
        assert.equal(await loc('#overlay .rp-voice-manage').innerText(),'管理仓库');
        await escape();assert.equal(await loc('#view [data-rp-action=preview]').count(),0);
        assert.equal(voiceCalls.length,0);assert.equal(previewCalls.length,0);
        await page.evaluate(()=>{Pipi.getState().voiceAvailability.modelReady=true;});
        await page.locator('.toast.visible').waitFor({state:'hidden'});
      }
      await cmd('model');await checkSheet('使用模型');assert.equal(await loc('#overlay input[name=persona-model]').count(),3);
      await click('#overlay [value=special]');await noSheet();
      await cmd('model');assert.ok(await loc('#overlay [value=special]').isChecked());
      await click('#overlay [name=persona-model][value=""]');await noSheet();
      await cmd('model');assert.ok(await loc('#overlay [name=persona-model][value=""]').isChecked());
      await click('#overlay [value=special]');await noSheet();
      await cmd('voice');await checkSheet('选择音色');await loc('#overlay [value=demo1]').waitFor();await shot(skin+'-voices');
      assert.equal(previewCalls.length,0);
      await click('#overlay [data-rp-pick-id] strong');await noSheet();
      await click('#view .back-btn');await loc('#alert-confirm').waitFor();await click('#overlay .alert-actions [data-close]');await noSheet();
      assert.ok(await loc('#view .rp-save').isEnabled());
      await page.goBack();await loc('#alert-confirm').waitFor();await click('#alert-confirm');await screen('role-personas');
      await noSheet();assert.deepEqual(errors,[]);
      console.log('PASS',skin,width,height);
    }
    await page.setViewportSize({width:390,height:844});
    await cmd('create-menu');await click('#overlay [data-sheet="0"]');await screen('role-persona-detail');
    assert.ok(await loc('#view .rp-save').isEnabled());
    await cmd('name');await loc('#overlay [name=value]').fill('小夏');await saveSheet();
    await cmd('write');await loc('#overlay .rp-writer textarea').fill('旧草稿');
    const replace=()=>choose(()=>click('#overlay #rp-upload'),'补充.txt',Buffer.from('保持\n原文\n'),'text/plain');
    await replace();await click('#overlay .alert-actions [data-close]');await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await loc('#overlay .rp-writer textarea').inputValue(),'旧草稿');
    await replace();await click('#alert-confirm');await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await loc('#overlay .rp-writer textarea').inputValue(),'保持\n原文\n');
    await click('#overlay .modal-back');await noSheet();
    const newArchive=await loc('#view .rp-archive').elementHandle();
    await cmd('save');await page.waitForFunction(()=>document.querySelector('#view .rp-save')?.disabled&&!PipiPersonas.busy());
    assert.ok(await newArchive.evaluate(el=>el===document.querySelector('#view .rp-archive')&&history.state.route.arg&&
      JSON.parse(document.querySelector('#view').dataset.pageKey)[1]===history.state.route.arg));
    assert.equal(await page.evaluate(()=>Pipi.getState().rolePersonas.find(p=>p.name==='小夏')?.prompt),'保持\n原文\n');
    await click('#view .back-btn');await screen('role-personas');
    await cmd('create-menu');
    await choose(()=>click('#overlay [data-sheet="1"]'),'南枝.txt',Buffer.from('第一行\n第二行\n'),'text/plain');
    await screen('role-persona-detail');
    assert.equal(await loc('#view .rp-name').innerText(),'南枝');
    await cmd('avatar');await choose(()=>click('#overlay [data-sheet="0"]'),'avatar.png',photos[0]);
    await loc('#view .rp-portrait img').waitFor();
    assert.doesNotMatch(await loc('#view').innerText(),/开场白/);
    await cmd('books');await click('#overlay [name=book]');await saveSheet();
    await cmd('city');await click('#overlay [value=杭州]');await noSheet();
    await tab('visual');
    for(let i=0;i<6;i++){
      const sel=`#view .rp-tile[data-group="${i<3?'faceReferences':'bodyReferences'}"][data-index="${i%3}"]`;
      await choose(()=>click(sel),'angle.png',photos[i+1]);await loc(sel+' img').waitFor();
    }
    assert.doesNotMatch(await loc('#view .rp-pane').innerText(),/外貌/);
    await tab('voice');await cmd('model');await click('#overlay [value=special]');await noSheet();
    await cmd('voice');await click('#overlay [data-rp-pick-id] strong');await noSheet();
    assert.equal(previewCalls.length,0);
    await cmd('make-friend');await loc('#alert-confirm').waitFor();
    assert.equal(await loc('#alert-confirm').innerText(),'立即去聊天');
    await click('#overlay .alert-actions [data-close]');await noSheet();await screen('role-personas');
    const saved=await page.evaluate(()=>Pipi.getState()),friend=saved.roles.at(-1),persona=saved.rolePersonas.at(-1);
    assert.equal(friend.rolePersonaId,persona.id);assert.equal(friend.name,'南枝');assert.equal(friend.city,'杭州');
    assert.equal(friend.region,'杭州');
    assert.equal(friend.voiceId,'demo1');assert.equal(friend.modelId,'special');assert.equal(friend.appearancePrompt,'');
    assert.equal(friend.outreachEnabled,true);assert.equal(friend.momentsAutoEnabled,true);
    assert.ok(saved.worldbooks[0].roleIds.includes(friend.id));
    assert.deepEqual([friend.avatar,...friend.faceReferences,...friend.bodyReferences],[persona.avatar,...persona.faceReferences,...persona.bodyReferences]);
    const refs=[persona.avatar,...persona.faceReferences,...persona.bodyReferences];
    assert.equal(new Set(refs).size,7);
    for(const ref of refs){assert.match(ref,/^\/api\/media\//);assert.equal((await page.request.get(origin+ref)).status(),200);}
    const backup=await (await page.request.get(origin+'/api/backup')).json();
    assert.ok(refs.every(ref=>backup.media[ref.split('/').at(-1)]));
    assert.equal(backup.state.messages.find(m=>m.roleId===friend.id).sender,'system');
    assert.doesNotMatch(JSON.stringify(backup.state.rolePersonas),/data:image/);
    await click('#view .rp-card-open[data-id="'+persona.id+'"]');
    await tab('voice');assert.doesNotMatch(await loc('#view .rp-pane').innerText(),/试听/);
    assert.equal(previewCalls.length,0);
    await tab('setting');
    assert.equal(await loc('#view [data-rp-action=make-friend]').count(),0);
    await cmd('link-friend');await checkSheet('管理绑定');
    assert.equal(await loc('#overlay [name=roleIds]:checked').inputValue(),friend.id);
    await click('#overlay [name=roleIds][value=""]');await saveSheet();
    await cmd('link-friend');await checkSheet('绑定好友');await click('#overlay [name=roleIds]');await saveSheet();
    assert.equal(await page.evaluate(()=>Pipi.getState().roles[0].voiceId),'demo1');
    for(const nextCity of ['广州','北京']){
      await cmd('city');await click('#overlay [value="'+nextCity+'"]');await noSheet();
      const portrait=await loc('#view .rp-portrait img').elementHandle();
      await cmd('save');
      await page.waitForFunction(()=>document.querySelector('#view .rp-save')?.disabled&&!PipiPersonas.busy());
      assert.equal(await loc('#overlay > *').count(),0);
      assert.ok(await portrait.evaluate(img=>img===document.querySelector('#view .rp-portrait img')));
      assert.equal(await page.evaluate(()=>Pipi.getState().roles[0].city),nextCity);
    }
    await click('#view .back-btn');await screen('role-personas');
    await show('new-friends');await click('#view [data-action=add-role]');
    await loc('#overlay [name=name]').fill('手动好友');
    await click('#overlay [data-pick-persona]');await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await loc('#overlay [name=name]').inputValue(),'手动好友');
    await saveSheet();await screen('new-friends');
    const direct=await page.evaluate(()=>Pipi.getState().roles.at(-1));
    assert.equal(direct.name,'手动好友');assert.equal(direct.rolePersonaId,'');
    assert.equal(direct.outreachEnabled,true);assert.equal(direct.momentsAutoEnabled,true);
    let ownerId=saved.roles[0].id;
    for(const skin of ['classic','moon','waterdrop']){
      await page.evaluate(async ({id,ownerId})=>Pipi.act('rolePersona.bind',{id,changes:[{roleId:ownerId,expectedPersonaId:id,selected:false}]}),{id:persona.id,ownerId});
      await page.setViewportSize({width:360,height:580});
      await page.evaluate(s=>PipiSkins.select(s),skin);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
      await show('new-friends');await click('#view [data-action=add-role]');
      const form=loc('#overlay > .page-editor form'),body=form.locator('.modal-body'),trigger=form.locator('[data-pick-persona]');
      const field=name=>form.locator('[name="'+name+'"]'),sheet=loc('#overlay > .pipi-picker-sheet');
      const before=await page.evaluate(()=>Pipi.getState().roles.length);
      const parent=await body.elementHandle();
      const stable=async()=>{
        await page.evaluate(async()=>{await Pipi.afterOverlayBack();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
        assert.ok(await parent.evaluate(el=>el===document.querySelector('#overlay > .page-editor .modal-body')&&el.offsetHeight>0&&el.scrollWidth<=el.clientWidth+1));
        assert.equal(await page.evaluate(()=>Pipi.getState().roles.length),before);
        assert.equal(await loc('#view').getAttribute('data-route'),'new-friends');
      };
      assert.equal(await trigger.count(),1);assert.equal(await field('rolePersonaId').count(),1);
      assert.equal(await form.locator('details,.pipi-picker-trigger').count(),0);
      assert.equal(await field('prompt').count(),0);
      assert.doesNotMatch(await form.innerText(),/角色人设|性格\/背景/);
      for(const key of ['name','remark','wechatId','bio','patText','momentsAutoEnabled','outreachEnabled'])assert.ok(await field(key).isVisible(),key);
      for(const key of ['momentsAutoEnabled','outreachEnabled'])assert.equal(await field(key).isChecked(),true);
      const clear=form.locator('[data-clear-persona]');
      const checkCard=async imported=>{
        assert.equal(await clear.isVisible(),imported);
        assert.equal(await trigger.locator('.friend-import-action').innerText(),imported?'更换':'选择');
        for(const width of [390,360]){
          await page.setViewportSize({width,height:580});await stable();
          await shot(skin+'-'+(imported?'imported':'manual')+'-'+width);
          const layout=await form.locator('.friend-import').evaluate(card=>{
            const lines=[...card.querySelectorAll('strong,small,.friend-import-action')];
            return [card.scrollWidth-card.clientWidth,...lines.map(el=>el.scrollWidth-el.clientWidth),
              ...lines.map(el=>el.offsetHeight-parseFloat(getComputedStyle(el).lineHeight))];
          });
          assert.ok(layout.every(x=>x<=1),skin+' '+width+' '+JSON.stringify(layout));
        }
      };
      await stable();await loc('#toast.visible').waitFor({state:'hidden'});
      assert.equal(await trigger.locator('strong').innerText(),'从设定仓库导入人设');
      assert.equal(await trigger.locator('small').innerText(),'一键带入头像、形象参考、音色与地区');
      assert.ok(await trigger.locator('.friend-import-icon svg').isVisible());
      await checkCard(false);
      await field('name').fill('手写名字');await field('remark').fill('朋友备注');
      await trigger.click();await sheet.waitFor();
      assert.doesNotMatch(await sheet.innerText(),/取消/);
      assert.equal(await sheet.locator('[data-preset=""]').innerText(),'不使用人设卡');
      await page.touchscreen.tap(140,35);await sheet.waitFor({state:'detached'});await stable();
      // Dispatch the offscreen trigger without Playwright scrolling it into view.
      const top=await body.evaluate(el=>{el.scrollTop=600;return el.scrollTop;});
      assert.ok(top>=400,'long form '+skin+' '+top);
      let previous=top;
      const checkScroll=async()=>{
        await stable();
        const actual=await body.evaluate(el=>el.scrollTop);
        assert.ok(actual>0&&actual===previous,skin+' '+JSON.stringify({previous,actual}));
        previous=actual;
      };
      const pick=async id=>{
        await trigger.evaluate(el=>el.click());await sheet.waitFor();await checkScroll();
        assert.ok(await sheet.evaluate(el=>el.contains(document.activeElement)));
        await sheet.locator('[data-preset="'+id+'"]').click();
        await sheet.waitFor({state:'detached'});await checkScroll();
      };
      await pick(persona.id);
      assert.equal(await field('name').inputValue(),persona.name);
      assert.ok(await form.locator('#pick-avatar').isDisabled());
      assert.ok(await form.locator('#pick-avatar img').isVisible());
      const summary=form.locator('[data-persona-summary]');
      assert.equal(await summary.locator('strong').innerText(),persona.name);
      assert.equal(await summary.locator('small').innerText(),'北京 · 晴雪 · 形象参考 6/6');
      assert.match(await summary.locator('small').getAttribute('title'),/世界书 临江书店 · 专属模型 special-demo/);
      assert.ok(await trigger.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0));
      const long=saved.rolePersonas.find(p=>p.name.startsWith('长名字'));
      await pick(long.id);assert.equal(await field('name').inputValue(),long.name);
      assert.equal(await trigger.locator('.rp-mini-avatar').innerText(),'长');
      assert.ok(await summary.locator('strong').evaluate(el=>el.scrollWidth>el.clientWidth&&getComputedStyle(el).textOverflow==='ellipsis'));
      await pick('');assert.equal(await field('name').inputValue(),'手写名字');
      assert.equal(await field('rolePersonaId').inputValue(),'');
      await pick(persona.id);await clear.evaluate(el=>el.click());await checkScroll();
      assert.equal(await field('rolePersonaId').inputValue(),'');assert.ok(await form.locator('#pick-avatar').isVisible());
      assert.equal(await field('name').inputValue(),'手写名字');
      await body.evaluate(el=>el.scrollTop=0);await trigger.click();await click('#overlay [data-preset="'+persona.id+'"]');await stable();
      await checkCard(true);
      assert.ok(await summary.evaluate(el=>el.offsetWidth>0&&el.scrollWidth<=el.clientWidth+1));
      await clear.tap();await stable();
      assert.equal(await field('name').inputValue(),'手写名字');
      assert.equal(await body.evaluate(el=>el.scrollTop),0);
      await trigger.tap();await sheet.locator('[data-preset="'+persona.id+'"]').tap();await stable();
      assert.equal(await field('remark').inputValue(),'朋友备注');
      await body.evaluate(el=>el.scrollTop=el.scrollHeight);
      const end=await body.evaluate(el=>el.scrollTop);
      await stable();
      assert.ok(await form.locator('#pick-role-cover').evaluate(el=>{
        const rect=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
      }));
      await shot(skin+'-switches');
      await field('outreachEnabled').click();await field('outreachEnabled').click();
      assert.equal(await body.evaluate(el=>el.scrollTop),end);
      await choose(()=>click('#pick-role-cover'),'cover.png',photos[2]);
      await click('.life-crop-dialog [data-crop-confirm]');await page.waitForFunction(()=>document.querySelector('#overlay [name=cover]').value);
      await stable();assert.equal(await body.evaluate(el=>el.scrollTop),end);
      await shot(skin+'-cover');
      await saveSheet();await screen('new-friends');
      const created=await page.evaluate(()=>Pipi.getState().roles.at(-1));
      ownerId=created.id;
      assert.deepEqual([created.name,created.rolePersonaId,created.region,created.city,created.voiceId,created.modelId,created.remark,created.prompt,created.outreachEnabled,created.momentsAutoEnabled],
        [persona.name,persona.id,'北京','北京','demo1','special','朋友备注','',true,true]);
      assert.deepEqual([created.avatar,...created.faceReferences,...created.bodyReferences],refs);
      assert.match(created.cover,/^\/api\/media\//);
      await page.evaluate(id=>Pipi.showView('role',id),created.id);await screen('role');
      assert.match(await loc('#view .role-hero').innerText(),/地区：北京/);
      await click('#view [data-action=contact-more]');await screen('contact-more');
      assert.equal(await loc('#view .contact-more-info p').first().innerText(),'北京');
      console.log('PASS import',skin,{top,previous,end});
      await page.evaluate(()=>{
        Pipi.openPage('滚动测试','<div style="height:760px"></div>'+PipiPicker.select([['a','甲'],['b','乙']],'a',{name:'sample',label:'选择'})+'<div style="height:600px"></div>',()=>{});
      });
      const standard=form.locator('.pipi-picker-trigger');
      await standard.waitFor();
      assert.equal(await body.evaluate(el=>{el.scrollTop=600;return el.scrollTop;}),600);
      for(const close of ['choose','escape','history']){
        assert.equal(await body.evaluate(el=>el.scrollTop),600,'before '+close);
        const box=await standard.boundingBox();
        await page.touchscreen.tap(box.x+30,box.y+box.height/2);await sheet.waitFor();
        assert.equal(await body.evaluate(el=>el.scrollTop),600,'opened '+close);
        assert.ok(await form.isVisible());
        if(close==='choose')await sheet.getByRole('option',{name:'乙'}).click();
        else if(close==='escape')await page.keyboard.press('Escape');
        else await page.goBack();
        await sheet.waitFor({state:'detached'});await page.evaluate(()=>Pipi.afterOverlayBack());
        assert.equal(await field('sample').inputValue(),'b');
        assert.equal(await body.evaluate(el=>el.scrollTop),600);
        assert.ok(await standard.evaluate(el=>el===document.activeElement));
      }
      await escape();
      await page.evaluate(id=>Pipi.showView('role-config',id),direct.id);
      await loc('#view [data-life-field=name]').waitFor();
      assert.equal(await loc('#view [data-basic-persona]').count(),0);
    }
    assert.equal(previewCalls.length,0);assert.equal(voiceCalls.length,0);
    assert.deepEqual(errors,[]);

    // Restore the exported media into another empty data directory, without
    // sharing browser cookies, database records, or uploaded files with it.
    const target=createApp({host:'127.0.0.1',port:0,dataDir:path.join(dir,'restore'),mediaTimers:false,
      resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:[baseUrl]});
    let context;
    try{
      const destination='http://127.0.0.1:'+(await target.listen()).port;
      context=await browser.newContext({baseURL:destination});
      const client=context.request;
      const setup=await client.post('/api/setup',{headers:{Origin:destination},data:{displayName:'导入测试',password:'Example_test_2026_113'}});
      assert.equal(setup.status(),200);
      const {csrfToken}=await setup.json();
      assert.equal((await client.get(refs[0])).status(),404);
      const result=await restoreWhenIdle(async()=>{
        const response=await client.post('/api/restore',{headers:{Origin:destination,'X-CSRF-Token':csrfToken},data:{confirm:true,backup}});
        return {status:response.status(),value:await response.json()};
      });
      assert.equal(result.status,200,result.value.error);
      const restored=(await client.get('/api/state'));
      assert.equal(restored.status(),200);
      const data=await restored.json(),copy=data.roles.find(r=>r.id===friend.id);
      assert.deepEqual(data.rolePersonas.find(p=>p.id===persona.id),persona);
      assert.deepEqual([copy.avatar,...copy.faceReferences,...copy.bodyReferences],refs);
      assert.equal(copy.region,'杭州');
      assert.equal(copy.modelId,'special');assert.equal(copy.personaModel,true);
      for(const ref of refs){
        const file=await client.get(ref);assert.equal(file.status(),200);
        assert.deepEqual(await file.body(),await (await page.request.get(origin+ref)).body());
      }
      console.log('PASS independent media restore');
    }finally{await context?.close();await target.close();}
  }catch(error){
    await shot('failure');
    console.error(errors,await page.evaluate(()=>[document.querySelector('#view')?.dataset.route,document.querySelector('#overlay')?.innerText.slice(0,300),document.querySelector('.toast')?.innerText]));
    throw error;
  }
});
