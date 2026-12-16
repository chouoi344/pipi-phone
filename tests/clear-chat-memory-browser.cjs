// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Standalone browser regression using an ephemeral app and synthetic SQLite data.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),MS=require('../lib/engine/memory-store.cjs');
async function run(browser,width,forget){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-clear-chat-'));
  const s=S.initial();S.apply(s,'role.save',{name:'夏日测试',outreachEnabled:false,momentsAutoEnabled:false});
  const role=s.roles[0],source=S.message(s,role,'user','我是测试消息');
  MS.upsertCard(dataDir,s,role.id,{id:'learned',content:'来自聊天'},{sourceMessages:[source]});
  MS.upsertCard(dataDir,s,role.id,{id:'manual',content:'手写记忆'});
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''}});
  let context;
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port,mobile=width<600,height=mobile?710:900;
    context=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(6500);page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.goto(origin);await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('测试');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Synthetic-clear-chat-2026');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    const click=locator=>mobile?locator.tap():locator.click();
    await click(page.locator('#view').getByText(role.name,{exact:true}).first());
    await click(page.locator('#view [data-action=chat-details]'));
    const open=page.locator('#view').getByText('清空聊天记录',{exact:true});
    const dialog=page.getByRole('alertdialog'),check=dialog.getByRole('checkbox',{name:'同时忘掉这段聊天学到的记忆'});
    await click(open);await check.waitFor();assert.equal(await check.isChecked(),false);
    await click(check);assert.ok(await check.isChecked());
    await click(dialog.getByText('取消',{exact:true}));await dialog.waitFor({state:'hidden'});
    const count=()=>app.db.prepare('SELECT COUNT(*) n FROM messages WHERE role_id=?').get(role.id).n;
    const cards=()=>MS.listCards(dataDir,s,role.id).map(c=>c.id).sort();
    assert.equal(count(),1);assert.deepEqual(cards(),['learned','manual']);
    await click(open);await check.waitFor();assert.equal(await check.isChecked(),false);
    if(forget)await click(check);
    const bounds=await dialog.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=height);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.PIPI_CLEAR_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_CLEAR_SHOTS,width+'-'+forget+'.png')});
    await click(dialog.locator('#alert-confirm'));await dialog.waitFor({state:'hidden'});
    assert.equal(count(),0);assert.deepEqual(cards(),forget?['manual']:['learned','manual']);assert.deepEqual(errors,[]);
    console.log({width,forget,bounds,cards:cards(),messages:count(),errors});
  }finally{
    await context?.close();await app.close();MS.close(dataDir);
    assert.equal(path.dirname(dataDir),os.tmpdir());assert.match(path.basename(dataDir),/^pipi-clear-chat-/);
    await fs.rm(dataDir,{recursive:true,force:true});
  }
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  try{for(const width of [360,1280])for(const forget of [false,true])await run(browser,width,forget);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
