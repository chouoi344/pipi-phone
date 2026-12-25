// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const output=path.resolve(process.env.PIPI_VOICE_SHOTS||'test-results/voice-upgrade');

async function run(browser,skin){
  const initial=S.initial();R.ensure(initial);
  for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});
  initial.settings.ai.sources.push({id:'local',name:'模拟',baseUrl:'http://127.0.0.1:1/v1',key:'fixture',kind:'chat'});
  initial.settings.ai.models.push({id:'chat',sourceId:'local',kind:'chat',model:'fixture-chat',capabilities:['text']});
  initial.settings.ai.assign.chat='chat';
  S.apply(initial,'role.save',{name:'小雨',momentsAutoEnabled:false});
  const role=initial.roles[0],audio='data:audio/wav;base64,'+(await fs.readFile(require.resolve('../lib/engine/assets/model-test.wav'))).toString('base64');
  const text=(sender,line)=>S.message(initial,role,sender,line);
  const voice=(sender,transcript,seconds,meta={})=>S.message(initial,role,sender,transcript,'voice',{meta:{audio,transcript,durationMs:seconds*1000,...meta}});
  text('user','到家了吗？');
  const heard=voice('assistant','刚到家，外面雨还挺大的。',4);
  text('assistant','阳台那盆茉莉开花了。');
  voice('user','真的呀？',2);
  text('user','明天一起去看花吧。');
  const unread=voice('assistant','好呀，明早我去接你。要是还下雨，我们就撑一把大伞慢慢走。',9,{voiceUnread:true});
  voice('user','好，我等你。',3);
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'voice-unread-'));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:['http://127.0.0.1:1/v1']});
  const ctx=await browser.newContext({viewport:{width:430,height:932},deviceScaleFactor:2,reducedMotion:'reduce'});
  try{
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port,p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
    await ctx.route('**/*',r=>/^https?:/.test(r.request().url())&&new URL(r.request().url()).origin!==origin?r.abort():r.continue());
    assert.equal((await ctx.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{password:'Isolated-voice-test',displayName:'安安'}})).status(),200);
    const open=async()=>{
      await p.goto(origin);
      await p.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
      await p.evaluate(async skin=>{
        PipiSkins.configure({waterdropActivated:true,moonActivated:true});
        await PipiSkins.select(skin);Pipi.showView('chat',Pipi.getState().roles[0].id);
      },skin);
      await p.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      await p.waitForFunction(()=>!document.querySelector('.navigation-snapshot'));
      await p.evaluate(()=>document.fonts.ready);
    };
    await open();
    const bubble=m=>p.locator('[data-bubble="'+m.id+'"]'),dots=p.locator('#chat-messages .voice-unread');
    assert.equal(await dots.count(),1);
    const widths=[430,320,375,1280];
    const checkRow=async(width,expanded)=>{
      await p.setViewportSize({width,height:932});await p.waitForTimeout(400);
      const sizes=await dots.evaluate(dot=>{
        const bubble=dot.closest('.message-bubble'),chat=dot.closest('#chat-messages'),transcript=dot.closest('.voice-body').querySelector('.voice-transcript');
        const b=bubble.getBoundingClientRect(),d=dot.getBoundingClientRect(),t=transcript?.getBoundingClientRect();
        const center=r=>r.top+r.height/2;
        const rows=[...chat.querySelectorAll('.voice-body .voice-message')].map(row=>{
          const icon=row.querySelector('.voice-signal'),i=icon.getBoundingClientRect(),n=row.querySelector('span').getBoundingClientRect();
          const mine=row.classList.contains('voice-mine'),axis=center(row.closest('.message-bubble').getBoundingClientRect());
          return {mine,offset:Math.abs(center(n)-axis),iconOffset:Math.abs(center(i)-axis),w:i.width,h:i.height,
            gap:mine?i.left-n.right:n.left-i.right,flip:new DOMMatrix(getComputedStyle(icon).transform).a,
            button:getComputedStyle(row,'::before').width,wave:getComputedStyle(row,'::after').height,align:getComputedStyle(row).alignItems};
        });
        return {skin:document.documentElement.dataset.skin,gap:d.left-b.right,dot:[d.width,d.height],color:getComputedStyle(dot).backgroundColor,
          offset:Math.abs(center(d)-center(b)),expanded:!!t,rows,
          visible:d.left>=0&&d.right<=chat.getBoundingClientRect().right&&d.top>=0&&d.bottom<=innerHeight,
          clear:!t||t.top>d.bottom&&t.top>b.bottom,overflow:[document.documentElement,chat,...chat.querySelectorAll('.message-row,.voice-transcript')].some(n=>n.scrollWidth>n.clientWidth+1)};
      });
      const {rows,...metrics}=sizes;
      console.log(width,JSON.stringify(metrics));
      assert.equal(sizes.skin,skin);assert.deepEqual(sizes.dot,[7,7]);assert.equal(sizes.expanded,expanded);
      assert.equal(sizes.color,skin==='moon'?'rgb(223, 86, 81)':'rgb(250, 81, 81)');
      assert.ok(sizes.offset<=1.5&&Math.abs(sizes.gap-8)<=.5);
      assert.ok(sizes.visible&&sizes.clear&&!sizes.overflow);
      assert.equal(rows.length,4);
      for(const row of rows){
        assert.equal(row.align,'center');assert.ok(row.offset<=1.5,JSON.stringify(row));
        if(skin==='moon'){
          assert.equal(row.button,'22px');assert.equal(row.wave,'16px');
        }else{
          assert.equal(row.w,18);assert.equal(row.h,18);assert.equal(row.flip,row.mine?-1:1);
          assert.ok(row.iconOffset<=1.5&&row.gap>=6&&row.gap<=8,JSON.stringify(row));
        }
      }
    };
    for(const width of widths)await checkRow(width,false);
    await bubble(unread).dispatchEvent('contextmenu');
    await p.getByRole('menuitem',{name:'转文字',exact:true}).click();
    const transcript=p.locator('#chat-messages .transcript-text');await transcript.waitFor();
    assert.equal(await transcript.innerText(),unread.content);
    for(const width of widths){
      await checkRow(width,true);
      if(width!==430)continue;
      await p.screenshot({path:path.join(output,'after-'+skin+'-voice.png')});
      if(skin==='classic'){
        const box=await bubble(unread).boundingBox(),cdp=await ctx.newCDPSession(p);
        // Four pixels per CSS pixel gives twice the resolution of the full-page shot.
        const clip={x:Math.round(box.x-12),y:Math.round(box.y+box.height/2-26),width:150,height:52,scale:4};
        const {data}=await cdp.send('Page.captureScreenshot',{format:'png',clip});
        await cdp.detach();
        const png=Buffer.from(data,'base64');assert.equal(png.readUInt32BE(16),600);
        await fs.writeFile(path.join(output,'after-classic-zoom.png'),png);
      }
    }
    await p.emulateMedia({reducedMotion:'no-preference'});
    const saved=p.waitForResponse(res=>res.url()===origin+'/api/voice/heard');
    await bubble(heard).click();
    await p.waitForFunction(()=>document.querySelector('audio')?.currentTime>0);
    const playing=await bubble(heard).evaluate(el=>{
      const row=el.querySelector('.voice-message'),svg=row.querySelector('svg'),button=getComputedStyle(row,'::before');
      return {hidden:getComputedStyle(svg).display==='none',pause:button.display==='block'&&button.maskImage.includes('data:image/svg+xml'),
        arcs:[...svg.querySelectorAll('path')].map(arc=>getComputedStyle(arc).animationName)};
    });
    if(skin==='moon')assert.ok(playing.hidden&&playing.pause,JSON.stringify(playing));
    else assert.deepEqual(playing.arcs,['bubble-wave-middle','bubble-wave-far']);
    await p.evaluate(()=>{const a=document.querySelector('audio');a.currentTime=a.duration-.05;});
    await p.waitForFunction(()=>!document.querySelector('audio'));
    assert.equal(await dots.count(),1,'重听旧语音不会启动连播');
    await bubble(unread).click();
    assert.equal((await saved).status(),200);
    assert.equal(await dots.count(),0);
    await p.waitForFunction(id=>document.querySelector('[data-bubble="'+id+'"]').dataset.voiceState==='playing',unread.id);
    await open();assert.equal(await dots.count(),0);
    assert.deepEqual(errors,[]);console.log('PASS',skin,'只重听当前语音，已听刷新后保持');
  }finally{await ctx.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
async function playbackFailure(browser){
  const initial=S.initial();R.ensure(initial);
  for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});
  S.apply(initial,'role.save',{name:'连播验收'});
  const audio='data:audio/wav;base64,'+(await fs.readFile(require.resolve('../lib/engine/assets/model-test.wav'))).toString('base64');
  const incoming=text=>S.message(initial,initial.roles[0],'assistant',text,'voice',{meta:{audio,durationMs:3000,voiceUnread:true}}).id;
  const ids=[incoming('A'),incoming('B')];
  S.message(initial,initial.roles[0],'assistant','插入一条文字');
  S.message(initial,initial.roles[0],'user','我的语音','voice',{meta:{audio,durationMs:3000}});
  ids.push(incoming('C'));
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'voice-blocked-'));
  const start=port=>createApp({dataDir,host:'127.0.0.1',port,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[]});
  let app=start(0);
  const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  try{
    await app.listen();
    const port=app.server.address().port,origin='http://127.0.0.1:'+port,heard=[];
    assert.equal((await ctx.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{password:'Isolated-voice-test',displayName:'安安'}})).status(),200);
    const open=async()=>{
      const page=await ctx.newPage();page.setDefaultTimeout(8000);
      page.on('request',req=>{if(req.url()===origin+'/api/voice/heard')heard.push(req.postDataJSON().messageId);});
      await page.goto(origin);
      await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
      await page.evaluate(()=>Pipi.showView('chat',Pipi.getState().roles[0].id));
      await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      return page;
    };
    const bubble=(p,id)=>p.locator('[data-bubble="'+id+'"]');
    const finish=async(p,id)=>{
      await p.waitForFunction(id=>document.querySelector('[data-bubble="'+id+'"]').dataset.voiceState==='playing',id);
      await p.evaluate(()=>{const a=document.querySelector('audio');a.currentTime=a.duration-.05;});
    };
    const flags=()=>ids.map(id=>JSON.parse(app.db.prepare('SELECT json FROM messages WHERE id=?').get(id).json).meta.voiceUnread===true);
    let page=await open();
    await bubble(page,ids[2]).waitFor();assert.equal(await page.locator('.voice-unread').count(),3);
    await page.evaluate(()=>{
      const play=HTMLMediaElement.prototype.play;window.attempts=0;
      HTMLMediaElement.prototype.play=function(){
        if(++window.attempts>1)return Promise.reject(new DOMException('blocked','NotAllowedError'));
        return play.call(this);
      };
    });
    await bubble(page,ids[0]).click();await finish(page,ids[0]);
    await page.waitForFunction(()=>attempts===2&&!document.querySelector('audio'));
    await bubble(page,ids[1]).click();await page.waitForFunction(()=>attempts===3&&!document.querySelector('audio'));
    assert.deepEqual(heard,[ids[0]]);assert.equal(await page.locator('.voice-unread').count(),2);
    await page.close();await app.close();app=start(port);await app.listen();
    assert.deepEqual(flags(),[false,true,true]);
    page=await open();await bubble(page,ids[2]).waitFor();
    assert.equal(await page.locator('.voice-unread').count(),2);
    await bubble(page,ids[0]).click();
    await finish(page,ids[0]);
    await page.waitForFunction(()=>!document.querySelector('audio'));
    assert.deepEqual(heard,[ids[0]]);assert.deepEqual(flags(),[false,true,true]);
    await bubble(page,ids[1]).click();
    for(const id of ids.slice(1))await finish(page,id);
    await page.waitForFunction(()=>!document.querySelector('audio'));
    assert.deepEqual(heard,ids);assert.deepEqual(flags(),[false,false,false]);
    assert.equal(await page.locator('.voice-unread').count(),0);
    console.log('PASS blocked playback, SQLite restart, replay A only, B → C across text and own audio and exactly one write each');
  }finally{await ctx.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
(async()=>{
  await fs.mkdir(output,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{channel:'chrome'})});
  try{await playbackFailure(browser);for(const skin of ['classic','moon','waterdrop'])await run(browser,skin);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
