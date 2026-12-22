// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const output=path.resolve(process.env.PIPI_VOICE_CONFIRM_OUTPUT||path.join(__dirname,'../test-results/voice-confirm'));
async function run(browser,width,skin){
  const dataDir=await fs.mkdtemp(path.join(output,'data-'));activation.seedInstallation(dataDir);const initial=S.initial();R.ensure(initial);for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});for(const name of ['录音隔离好友','通知隔离好友'])S.apply(initial,'role.save',{name,voiceMode:'off'});
  initial.settings.ai.sources.push({id:'local',name:'本地模拟',baseUrl:'http://127.0.0.1:1/v1',key:'fixture',kind:'chat'});
  initial.settings.ai.models.push({id:'chat',sourceId:'local',kind:'chat',model:'fixture-chat',capabilities:['text']});
  initial.settings.ai.assign.chat='chat';
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:['http://127.0.0.1:1/v1'],waterdropPublicKey:activation.publicKey});await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port,context=await browser.newContext({viewport:{width,height:844},permissions:['microphone'],reducedMotion:'reduce'}),page=await context.newPage(),errors=[],sent=[],transcribed=[];let mode='success',gate=null;
  async function waitCount(events,count){
    const deadline=Date.now()+5000;
    while(events.length<count&&Date.now()<deadline)await page.waitForTimeout(25);
    assert.equal(events.length,count);
  }
  // Five rapid recordings exceed the upload quota. Give each real WAV its content URL locally.
  await page.route('**/api/media/upload',route=>{
    const wav=route.request().postDataBuffer();
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    const hash=require('node:crypto').createHash('sha256').update(wav).digest('hex');
    return route.fulfill({json:{url:'/api/media/'+hash+'.wav'}});
  });
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/voice/transcribe',async route=>{transcribed.push(route.request().postDataJSON());if(gate)await gate.promise;await route.fulfill({status:mode==='error'?403:200,contentType:'application/json',body:JSON.stringify(mode==='error'?{error:'模型鉴权失败 sk-private-token token=private https://provider.invalid/secret'}:{text:mode==='empty'?'':'识别到的原文'})});});
  for(const endpoint of ['/api/chat','/api/chat/send'])await page.route('**'+endpoint,async route=>{sent.push({path:endpoint,body:route.request().postDataJSON()});await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({state:await page.evaluate(()=>Pipi.getState())})});});
  try{
    const setup=await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{password:'Voice-confirm-isolated',displayName:'录音确认验收'}});assert.equal(setup.status(),200);await page.goto(origin);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    const status=await(await context.request.get(origin+'/api/status')).json(),activated=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});assert.equal(activated.status(),200);const appearance=await activated.json();
    await page.evaluate(async({skin,appearance})=>{PipiSkins.configure(appearance);await PipiSkins.select(skin);Pipi.showView('chat',Pipi.getState().roles[0].id);PipiEngine.serviceReady=kind=>kind==='stt';PipiStateSync.needsMetadata=()=>false;window.voiceNow=Date.now.bind(Date);window.voiceOffset=0;Date.now=()=>voiceNow()+voiceOffset;},{skin,appearance});await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();await page.locator('#compose-text').fill('录音确认仍保留的草稿');await page.locator('[data-action=toggle-voice]').click();
    const card=page.locator('.voice-confirm-card');
    async function record(text=true,{timer=false}={}){
      await page.waitForFunction(()=>!history.state?.overlay);const button=page.locator('[data-record]'),box=await button.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.locator('.vg-wave-live').waitFor();await page.waitForTimeout(650);
      assert.equal(await page.locator('.vg-time').innerText(),'00:00');
      if(timer){await page.evaluate(()=>voiceOffset=51000);await page.waitForTimeout(300);assert.equal(await page.locator('.vg-time').getAttribute('class'),'vg-time is-ending');assert.match(await page.locator('.vg-time').innerText(),/^00:5[12]$/);await page.screenshot({path:path.join(output,`timer-${skin}-${width}.png`)});await page.evaluate(()=>voiceOffset=0);}
      if(text){const target=await page.locator('.vg-target[data-mode=text] span').boundingBox();await page.mouse.move(target.x+target.width/2,target.y+target.height/2);}await page.mouse.up();if(text)await card.waitFor();
    }
    gate=Promise.withResolvers();await record(true,{timer:true});assert.equal(await card.locator('[data-voice-confirm]').isDisabled(),true);assert.equal(await card.locator('[data-voice-original]').isEnabled(),true);assert.equal(await card.locator('[data-voice-cancel]').isEnabled(),true);assert.equal(sent.length,0);const geometry=await card.evaluate(node=>{const style=getComputedStyle(node);return {left:style.left,right:style.right,padding:style.padding,radius:style.borderRadius};});assert.deepEqual(geometry,{left:'18px',right:'18px',padding:'16px',radius:skin==='waterdrop'?'26px':'18px'});
    const actions=card.locator('.voice-confirm-actions');
    assert.ok(await actions.evaluate(row=>row.scrollWidth<=row.clientWidth),'voice actions must fit the card at '+width);
    await page.screenshot({path:path.join(output,`loading-${skin}-${width}.png`)});
    gate.resolve();gate=null;await card.locator('textarea').waitFor({state:'visible'});await card.locator('textarea').fill('我修改后确认发送的文字');await page.screenshot({path:path.join(output,`editing-${skin}-${width}.png`)});assert.equal(sent.length,0);await card.locator('[data-voice-confirm]').click();await page.waitForFunction(()=>!document.querySelector('.voice-confirm-card'));await waitCount(sent,1);assert.equal(sent[0].path,'/api/chat/send');assert.equal(sent[0].body.text,'我修改后确认发送的文字');assert.equal(sent[0].body.audio,undefined);
    mode='error';await record();await card.locator('.voice-confirm-error').waitFor({state:'visible'});assert.match(await card.locator('.voice-confirm-error').innerText(),/模型鉴权失败/);assert.doesNotMatch(await card.locator('.voice-confirm-error').innerText(),/sk-private|token=private|provider.invalid/);assert.equal(await card.locator('[data-voice-original]').getAttribute('class'),'is-primary');assert.equal(await card.locator('[data-voice-confirm]').isDisabled(),true);await page.screenshot({path:path.join(output,`error-${skin}-${width}.png`)});await card.locator('[data-voice-cancel]').click();await card.waitFor({state:'detached'});assert.equal(sent.length,1);
    mode='empty';await record();await card.locator('.voice-confirm-error').waitFor({state:'visible'});assert.match(await card.locator('.voice-confirm-error').innerText(),/没有识别到文字/);await card.locator('[data-voice-original]').click();await card.waitFor({state:'detached'});await waitCount(sent,2);assert.equal(sent[1].path,'/api/chat/send');assert.equal(sent[1].body.audio,transcribed.at(-1).audio);assert.ok(sent[1].body.durationMs>=500);
    mode='success';gate=Promise.withResolvers();await record();await waitCount(transcribed,4);const pendingGate=gate;await card.locator('[data-voice-original]').click();await card.waitFor({state:'detached'});pendingGate.resolve();gate=null;await waitCount(sent,3);assert.equal(sent[2].path,'/api/chat/send');assert.equal(sent[2].body.audio,transcribed.at(-1).audio);
    await page.evaluate(()=>PipiEngine.serviceReady=()=>false);const sttBefore=transcribed.length;await record(false);await waitCount(sent,4);assert.equal(sent[3].path,'/api/chat/send');await record();await card.locator('.voice-confirm-error').waitFor({state:'visible'});assert.match(await card.locator('.voice-confirm-error').innerText(),/未配置语音转文字模型，已保留原语音/);assert.equal(transcribed.length,sttBefore);
    assert.equal(await page.evaluate(()=>PipiPageState.openChat(Pipi.getState().roles[1].id)),false);assert.equal(await page.locator('#view').getAttribute('data-chat-role'),initial.roles[0].id);assert.equal(await page.evaluate(()=>PipiPageState.back('commit',1,'left')),true);await card.waitFor({state:'detached'});await record();await page.keyboard.press('Escape');await card.waitFor({state:'detached'});assert.equal(sent.length,4);await page.locator('[data-action=toggle-voice]').click();assert.equal(await page.locator('#compose-text').innerText(),'录音确认仍保留的草稿');
    assert.deepEqual(errors,[]);return {width,skin,timerAndWarning:true,loadingEditableError:true,noBlindSend:true,editedTextOnly:true,originalAudioPreserved:true,cancelAndIncomingGuard:true,missingSTTStillRecords:true,composerDraftPreserved:true,errors};
  }finally{gate?.resolve();await context.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
async function main(){await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,channel:'chrome',args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});try{const results=[];for(const width of [320,390,1280])for(const skin of ['classic','waterdrop']){const result=await run(browser,width,skin);results.push(result);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log('PASS voice confirmation browser',JSON.stringify(result));}}finally{await browser.close();}}
main().catch(error=>{console.error(error);process.exitCode=1;});
