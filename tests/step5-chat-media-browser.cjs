/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const sharp=require('sharp');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const S=require('../lib/state.cjs');

async function main(){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step5-media-'));
  const state=S.initial();
  S.apply(state,'role.save',{name:'桌面媒体验收好友'});
  const role=state.roles[0],clip=await fs.readFile(path.join(__dirname,'../lib/engine/assets/model-test.wav'));
  const audio='data:audio/wav;base64,'+clip.toString('base64');
  const link=S.message(state,role,'assistant','测验 https://example.test/路径?a=1&b=2，www.example.test。javascript:alert(1) https://fake.test@else.test','text');
  const first=S.message(state,role,'assistant','第一条语音','voice',{meta:{audio,durationMs:4015}});
  S.message(state,role,'assistant','中间的文字','text');
  const second=S.message(state,role,'assistant','第二条语音','voice',{meta:{audio,durationMs:4015}});
  const app=createApp({dataDir:temp,host:'127.0.0.1',port:0,initialState:()=>state,mediaTimers:false,requireSetupToken:false});
  let browser;
  try{
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome'});
    const ctx=await browser.newContext({viewport:{width:1280,height:844},serviceWorkers:'block'});
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>errors.push(error.message));
    await ctx.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'媒体验收',password:'Browser-Media-Local-Only'}});
    await page.goto(origin);await page.locator('#view .conversation').click();
    const bubble=(id)=>page.locator('#view [data-bubble="'+id+'"]');
    await bubble(link.id).waitFor();
    const urls=await bubble(link.id).locator('a').evaluateAll(links=>links.map(node=>[node.textContent,node.href,node.rel]));
    assert.deepEqual(urls,[
      ['https://example.test/路径?a=1&b=2','https://example.test/%E8%B7%AF%E5%BE%84?a=1&b=2','noopener noreferrer'],
      ['www.example.test','https://www.example.test/','noopener noreferrer']
    ]);
    await ctx.route('https://example.test/**',route=>route.fulfill({body:'隔离链接验收'}));
    const [popup]=await Promise.all([page.waitForEvent('popup'),bubble(link.id).locator('a').first().press('Enter')]);
    await popup.waitForLoadState();
    assert.equal(new URL(popup.url()).hostname,'example.test');
    await popup.close();
    let pauseAt=null;
    if(!process.argv.includes('--without-audio')){
      await bubble(first.id).click();
      await page.waitForFunction(id=>document.querySelector('[data-bubble="'+id+'"]').dataset.voiceState==='playing',first.id);
      await page.waitForFunction(()=>document.querySelector('audio').currentTime>.12);
      await bubble(first.id).click();
      const paused=await page.locator('audio').evaluate(el=>({stopped:el.paused,time:el.currentTime}));
      assert.ok(paused.stopped&&paused.time>.12);
      pauseAt=paused.time;
      assert.equal(await bubble(first.id).getAttribute('data-voice-state'),'paused');
      await bubble(first.id).click();
      await page.waitForFunction(id=>document.querySelector('[data-bubble="'+id+'"]').dataset.voiceState==='playing',second.id);
      assert.equal(await page.locator('audio').count(),1);
    }
    const pngs=await Promise.all(['#f37053','#3d6da8'].map(background=>
      sharp({create:{width:48,height:32,channels:3,background}}).png().toBuffer().then(buffer=>buffer.toString('base64'))));
    const composer=page.locator('#compose-text');
    await composer.fill('这段草稿继续保留');
    for(const event of ['paste','drop']){
      await composer.evaluate((editor,{pngs,event})=>{
        const data=new DataTransfer();
        for(const [i,png] of pngs.entries()){
          const bytes=Uint8Array.from(atob(png),char=>char.charCodeAt(0));
          data.items.add(new File([bytes],'pipi-'+i+'.png',{type:'image/png'}));
        }
        const options={bubbles:true,cancelable:true};
        editor.dispatchEvent(event==='paste'?new ClipboardEvent('paste',{...options,clipboardData:data}):
          new DragEvent('drop',{...options,dataTransfer:data}));
      },{pngs,event});
      await page.waitForFunction(count=>Pipi.getState().messages.filter(m=>m.sender==='user'&&m.type==='image').length===count,event==='paste'?2:4);
      assert.equal(await composer.innerText(),'这段草稿继续保留');
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({validLinks:urls.length,pauseAt,continued:pauseAt!==null,imagesSent:4,draftPreserved:true,errors}));
  }finally{
    await browser?.close();await app.close();await fs.rm(temp,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
