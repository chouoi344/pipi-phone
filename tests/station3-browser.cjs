// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto'),secret=()=>randomBytes(32).toString('hex');
const out=process.env.PIPI_VALIDATION_DIR;
async function run(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'station3-')),errors=[];
  const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const s=S.initial();S.apply(s,'role.save',{name:'小夏',momentsAutoEnabled:false,outreachEnabled:false});
  s.settings.timezone='Asia/Tokyo';
  const r=s.roles[0],roleId=r.id,midnight=Date.parse('2026-01-03T00:00:00+08:00');
  const early=S.message(s,r,'user','云朵很白','text',{createdAt:midnight-60000});
  S.message(s,r,'assistant','跨天的回复','text',{createdAt:midnight,meta:{quote:S.quote(s,r.id,early.id)}});
  for(let i=0;i<100;i++)S.message(s,r,'user','普通记录 '+i);
  S.apply(s,'moment.create',{content:'纸鸢动态'});const post=s.moments[0];
  const friendPost={...structuredClone(post),id:randomUUID(),authorId:r.id,content:'好友权限联动'};
  s.moments.push(friendPost);
  S.apply(s,'favorite.save',{content:'纸鸢笔记'});
  const payments=['pending','returned','received'].map((status,i)=>{
    const tx=A.transfer(s,r.id,{type:'transfer',amountCents:450+i},'assistant',R.values(s,'actions'));
    if(i)A.settle(s,tx.id,i===1?'return':'receive','user',r.id);
    return tx;
  });
  const base={host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[]};
  const app=createApp({...base,dataDir:path.join(root,'remote'),initialState:()=>s});
  let local,current;
  try{
    const origin='http://127.0.0.1:'+(await app.listen()).port;
    const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:secret(),displayName:'主人'})});
    const cookie=setup.headers.get('set-cookie').split(';')[0];
    await setup.json();
    const status=await (await fetch(origin+'/api/status',{headers:{Cookie:cookie}})).json();
    const act=async(type,payload)=>{
      const response=await fetch(origin+'/api/action',{method:'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':status.csrfToken,'Content-Type':'application/json'},body:JSON.stringify({type,payload})});
      const result=await response.json();assert.equal(response.status,200,result.error);return result;
    };
    await act('memory.save',{roleId,content:'纸鸢回忆'});
    async function open(url,cookies,offline=false){
      const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Shanghai',serviceWorkers:'block',reducedMotion:'reduce'});
      current=page;page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
      await page.context().addCookies(cookies.map(c=>({name:c.split('=')[0],value:c.split('=')[1],url})));
      if(offline)await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
      await page.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
      await page.goto(url);await page.locator('#view[data-route=chats]').waitFor();
      await page.evaluate(()=>Pipi.ensureMetadata());return page;
    }
    async function show(page,name,arg){
      await page.evaluate(([name,arg])=>Pipi.showView(name,arg),[name,arg]);
      await page.locator('#view[data-route="'+name+'"]').waitFor();
      await page.waitForFunction(()=>!PipiViewStack.active().isTransitioning());
    }
    const shot=async name=>{if(out)await current.screenshot({path:path.join(out,name+'.png')});};
    const page=await open(origin,[cookie]),detail=page.locator('.moment-detail');
    await show(page,'global-search');await page.locator('#list-search').fill('纸鸢');
    for(const [kind,selector] of [['favorite','.favorite-detail'],['memory','[data-memory-id]'],['moment','.moment-detail']]){
      await page.locator('#view [data-source-kind="'+kind+'"]').first().click();
      await page.locator('#overlay '+selector).waitFor();
      assert.match(await page.locator('#overlay').innerText(),/纸鸢/);
      if(kind!=='moment')await page.locator('.modal-back').click();
    }
    console.log('PASS C17 opened all three sources using current objects');
    await detail.locator('summary').click();await detail.locator('[aria-label="评论"]').click();
    const draft=page.locator('.moment-comment-bar textarea');await draft.fill('还没有发送');
    await act('moment.comment',{id:post.id,content:'跨端新评论',requestId:randomUUID()});
    await detail.getByText('跨端新评论',{exact:false}).first().waitFor();
    await act('moment.like',{id:post.id,liked:true});
    await detail.locator('[data-like]').filter({hasText:'取消'}).waitFor({state:'attached'});
    assert.equal(await draft.inputValue(),'还没有发送');await shot('detail-live');
    await act('moment.delete',{id:post.id});await detail.getByText('这条朋友圈已删除').waitFor();
    assert.equal(await draft.inputValue(),'还没有发送');await page.locator('.modal-back').click();
    console.log('PASS C21 comment, like and deletion while draft remains');
    await page.locator('#list-search').fill('权限联动');
    await page.locator('#view [data-source-kind="moment"]').first().click();
    await detail.getByText('好友权限联动').waitFor();
    await detail.locator('summary').click();await detail.locator('[aria-label="评论"]').click();
    await draft.fill('保留草稿');
    await act('role.save',{id:roleId,permissions:{hideTheirMoments:true}});
    await detail.getByText('这条朋友圈已无法查看').waitFor();
    assert.doesNotMatch(await detail.innerText(),/好友权限联动/);
    assert.equal(await draft.inputValue(),'保留草稿');await page.locator('.modal-back').click();
    console.log('PASS C21 permission revoked while open hides content and keeps unsent draft');
    await show(page,'chat-info',roleId);
    assert.equal(await page.getByRole('button',{name:/强提醒/}).count(),0);
    await shot('chat-info');
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#view [data-action=export-chat]').click()]);
    assert.equal(await page.locator('#overlay input[type=date]').count(),0);
    assert.equal(download.suggestedFilename(),'聊天记录-小夏.txt');
    const text=await fs.readFile(await download.path(),'utf8');
    assert.match(text,/2026-01-02 23:59:00  主人\n云朵很白\n\n2026-01-03 00:00:00  小夏\n引用｜云朵很白\n跨天的回复/);
    assert.equal((text.match(/普通记录 \d+/g)||[]).length,100);
    assert.doesNotMatch(text,/纸鸢|apiKey|settings|token|password/i);
    console.log('PASS C15/C20 direct full TXT download, device timezone and cross-day quote');
    await show(page,'wallet');await page.evaluate(()=>PipiFeatures.walletBills());
    for(const [i,tx] of payments.entries()){
      const row=page.locator('[data-wallet-transaction="'+tx.id+'"]');await row.waitFor();
      assert.equal((await row.innerText()).includes('+'),i===2);
    }
    await shot('wallet');
    await page.locator('[data-wallet-transaction="'+payments[0].id+'"]').click();
    const bill=page.locator('.wallet-transaction-detail');await bill.waitFor();
    assert.match(await bill.innerText(),/零钱变动/);assert.doesNotMatch(await bill.innerText(),/收入|\+/);
    await page.close();console.log('PASS C18 pending, returned, received rows and pending detail');
    const assets=path.join(root,'assets');await require('../scripts/build-assets.cjs').writeRelease(assets);
    const gate=secret(),profile={origin,cookie,key:secret(),localToken:secret(),installationId:status.appearance.installationId,session:status.appSessionScope,dataVersion:status.phoneDataVersion};
    const start=async()=>{
      local=createApp({...base,dataDir:path.join(root,'phone'),localMode:true,localGateSecret:gate,phoneLoopbackTest:true,phoneProfile:profile,initialState:S.initial,publicDir:assets});
      return 'http://127.0.0.1:'+(await local.listen()).port;
    };
    const first=await start(),auth={Cookie:'pipi_session='+profile.localToken,'X-Pipi-Local-Gate':gate};
    const login=await (await fetch(first+'/api/status',{headers:auth})).json();
    const epoch=local.db.prepare("SELECT value FROM meta WHERE key='chatEpoch'").get().value;
    const namespace=JSON.stringify(['paired',login.appearance.installationId,login.phoneProfileId,login.appSessionScope,epoch]);
    const id='p2_'+epoch+'_'+randomUUID();
    const put=await fetch(first+'/api/chat/local-outbox',{method:'POST',headers:{...auth,Origin:first,'X-CSRF-Token':login.csrfToken,'Content-Type':'application/json'},body:JSON.stringify({namespace,op:'put',roleId,id,row:{roleId,requestId:id,stamp:secret(),text:'未发出的旧草稿',phase:'unknown'}})});
    assert.equal(put.status,200);await put.json();await local.close();profile.localToken=secret();
    const url=await start(),p=await open(url,['pipi_session='+profile.localToken,'pipi_local_gate='+gate],true);
    assert.ok(await p.evaluate(()=>Pipi.isPaired()&&!navigator.onLine));
    await p.setViewportSize({width:320,height:720});
    await show(p,'role-config',roleId);
    await p.locator('#view [data-life-category=schedule]').click();
    const heading=p.locator('#view .life-card-heading[data-life-scope=schedule] h3');
    await heading.waitFor();
    const lines=await heading.evaluate(node=>{
      const rows=new Map(),range=document.createRange();
      for(let i=0;i<node.textContent.length;i++){
        range.setStart(node.firstChild,i);range.setEnd(node.firstChild,i+1);
        const top=range.getBoundingClientRect().top;
        rows.set(top,(rows.get(top)||'')+node.textContent[i]);
      }
      return [...rows.values()];
    });
    await shot('paired-schedule-320');
    assert.equal(lines.join(''),'日程与穿搭 · 服务器控制，未同步');
    assert.ok(lines.every(line=>line.trim().length>1)&&lines.some(line=>line.includes('服务器控制，未同步')));
    console.log('PASS 320px paired schedule title',lines);
    await p.setViewportSize({width:390,height:844});
    await show(p,'chat-search',roleId);
    assert.deepEqual(await p.locator('#view [data-chat-search-filter]').allTextContents(),['图片','链接','语音','交易','合并转发']);
    await p.locator('#chat-search').fill('云朵很白');await p.locator('[data-search-message="'+early.id+'"]').waitFor();
    await shot('offline-history');
    console.log('PASS C05/C16 paired loopback offline beyond 81 and real filters');
    await show(p,'account-security');assert.ok(await p.locator('[data-account-password]').isDisabled());
    await show(p,'backup');
    assert.equal(await p.locator('[data-action=restore-backup]').count(),0);
    await p.locator('#view a[href="/__android/standalone"]').filter({hasText:'切换到独立单机模式'}).waitFor();
    await shot('paired-backup');
    await show(p,'engine-functions');await p.locator('[data-module=outreach]').first().waitFor();
    assert.ok(await p.locator('#view [data-module=outreach]').first().isDisabled());await shot('paired-functions');
    await show(p,'chat-info',roleId);await p.locator('[data-action=review-drafts]').click();
    await p.getByText('未发出的旧草稿').waitFor();await shot('drafts');await p.locator('[data-recover]').click();
    await p.locator('.page-editor').waitFor({state:'detached'});await show(p,'chat',roleId);
    await p.locator('[data-failed-send]').first().waitFor();
    assert.equal(local.db.prepare("SELECT count(*) AS n FROM messages WHERE instr(json,'未发出的旧草稿')").get().n,0);
    assert.deepEqual(errors,[]);console.log('PASS C03/C06/C07 paired controls and explicit draft recovery, zero automatic send');
  }catch(error){
    if(current&&!current.isClosed()&&out)await current.screenshot({path:path.join(out,'browser-issue.png')});
    console.error(errors);throw error;
  }finally{
    await browser.close();await local?.close();await app.close();
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^station3-\w{6}$/);
    await fs.rm(root,{recursive:true,force:true,maxRetries:4});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
