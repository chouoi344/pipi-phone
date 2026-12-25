// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),S=require('../lib/state.cjs'),MS=require('../lib/engine/memory-store.cjs'),{createApp}=require('../server.cjs');
const out=path.resolve(process.env.PIPI_VALIDATION_DIR||path.join(__dirname,'../.codex/validation/step6-client0130')),results=[],visualOnly=process.argv.includes('--visual-only'),warningOnly=process.argv.includes('--warning-only');let browser;
const password='Isolated-Step6-0130',newPassword='Changed-Step6-0130';
async function route(page,name,arg){await page.evaluate(({name,arg})=>window.Pipi.showView(name,arg),{name,arg});await page.waitForFunction(name=>document.querySelector('#view')?.dataset.route===name&&!document.querySelector('.navigation-snapshot'),name);}
async function shot(page,filename){await page.locator('#toast.visible').waitFor({state:'hidden'});await page.waitForTimeout(350);await page.screenshot({path:path.join(out,filename)});}
async function close(page){await page.evaluate(()=>window.Pipi.closeModal(false));await page.waitForFunction(()=>!document.querySelector('#overlay > *'));}
async function run(width,height,skin,legacy=false){
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step6-ui-')),initial=S.initial(),now=Date.now();S.apply(initial,'role.save',{name:'原有隔离好友',momentsAutoEnabled:true});const roleId=initial.roles[0].id;initial.settings.modules.schedule={enabled:false,autoGenerate:false};initial.settings.timezone='Asia/Shanghai';initial.personaFolders=[{id:'folder-a',name:'故事目录'},{id:'folder-b',name:'旅行目录'}];initial.rolePersonas=[{id:'persona-a',name:'共同关键词甲',prompt:'故事角色正文',folderId:'folder-a',createdAt:now},{id:'persona-b',name:'共同关键词乙',prompt:'旅行角色正文',folderId:'folder-b',createdAt:now},{id:'persona-root',name:'共同关键词丙',prompt:'未分类角色正文',folderId:'',createdAt:now}];
 MS.upsertCard(dataDir,initial,roleId,{id:'recent-archive',content:'最近回忆到的旧约定',memoryType:'EVENT',status:'archived',createdAt:Date.parse('2026-01-02T12:00:00Z'),lastMentionedAt:now},{skipMirrorSync:true});MS.upsertCard(dataDir,initial,roleId,{id:'unmentioned-archive',content:'暂未聊起的较新记录',memoryType:'EVENT',status:'archived',createdAt:Date.parse('2026-11-02T12:00:00Z')},{skipMirrorSync:true});
 const app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>initial});await app.listen();const base='http://127.0.0.1:'+app.server.address().port,context=await browser.newContext({viewport:{width,height},colorScheme:'dark'}),page=await context.newPage(),errors=[],requests=[],others=[];page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{const pathname=new URL(request.url()).pathname;if(pathname.startsWith('/api/account')||pathname==='/api/action')requests.push({path:pathname,body:request.postData()?request.postDataJSON():null});});
 const check=async(name,fn)=>{if(visualOnly&&!/new friend|moments keeps|recently mentioned/.test(name)||warningOnly&&!name.startsWith('45000-message'))return;await fn();results.push({width,skin,legacy,name,passed:true});console.log('PASS '+width+' '+skin+(legacy?' legacy':'')+' '+name);};
 const loginOther=async pass=>{const other=await browser.newContext();others.push(other);const response=await other.request.post(base+'/api/login',{data:{password:pass},headers:{Origin:base}});assert.equal(response.status(),200);return other;};
 try{
  if(legacy)await page.route('**/api/status',async route=>{const response=await route.fetch(),json=await response.json();delete json.accountSecurity;delete json.messageLimit;delete json.momentExclusions;await route.fulfill({response,json});});
  await page.goto(base);await page.locator('#dismiss-notice').click();await page.locator('[name=displayName]').fill('第六阶段隔离用户');await page.locator('[name=password]').fill(password);await page.locator('[name=confirmPassword]').fill(password);await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();await page.evaluate(skin=>document.documentElement.dataset.skin=skin,skin);
  if(legacy){await check('legacy status hides account entry and disables the new message warning',async()=>{await route(page,'settings');assert.equal(await page.locator('[data-action=account-security]').count(),0);await page.evaluate(()=>window.Pipi.showView('account-security'));assert.equal(await page.locator('#view').getAttribute('data-route'),'settings');await page.evaluate(()=>window.PipiMessageLimit.check({messages:{length:45000},settings:{timezone:'Asia/Shanghai'}}));assert.doesNotMatch(await page.locator('#toast').textContent(),/消息快到上限/);assert.equal(requests.filter(request=>request.path.startsWith('/api/account')).length,0);assert.equal(await page.evaluate(()=>window.Pipi.supportsMomentExclusions()),false);});return;}
  await check('account page counts three valid sessions and revokes only the other devices',async()=>{const one=await loginOther(password),two=await loginOther(password);await route(page,'settings');await page.locator('[data-action=account-security]').click();await page.locator('#view .account-content').getByText('3 个',{exact:true}).waitFor();await page.locator('[data-account-revoke]').click();await page.locator('#alert-confirm').click();await page.locator('#view .account-content').getByText('1 个',{exact:true}).waitFor();assert.equal((await one.request.get(base+'/api/state')).status(),401);assert.equal((await two.request.get(base+'/api/state')).status(),401);assert.equal((await context.request.get(base+'/api/state')).status(),200);assert.equal(await page.locator('[data-account-revoke]').isDisabled(),true);});
  await check('password sheet cancels outside, keeps failed fields and changes password without logging out this device',async()=>{const other=await loginOther(password);await page.locator('[data-account-password]').click();await page.locator('#overlay [name=newPassword]').fill(newPassword);await page.locator('#overlay').click({position:{x:120,y:120}});await page.waitForFunction(()=>!document.querySelector('#overlay [name=newPassword]'));await page.locator('[data-account-password]').click();await page.locator('#overlay [name=currentPassword]').fill(password);await page.locator('#overlay [name=newPassword]').fill(newPassword);await page.locator('#overlay [name=confirmPassword]').fill('Different-Step6-0130');const count=requests.filter(request=>request.path==='/api/account/password').length;await page.locator('#overlay .modal-submit').click();await page.getByText('两次输入的新密码不一致',{exact:true}).waitFor();assert.equal(requests.filter(request=>request.path==='/api/account/password').length,count);await page.locator('#overlay [name=currentPassword]').fill('Incorrect-Old-Password');await page.locator('#overlay [name=confirmPassword]').fill(newPassword);await page.locator('#overlay .modal-submit').click();await page.waitForFunction(()=>document.querySelector('.modal-error')?.textContent&&!document.querySelector('.modal-error').textContent.includes('不一致'));assert.equal(await page.locator('#overlay [name=newPassword]').inputValue(),newPassword);await shot(page,'password-'+skin+'-'+width+'.png');await page.locator('#overlay [name=currentPassword]').fill(password);await page.locator('#overlay .modal-submit').click();await page.waitForFunction(()=>!document.querySelector('#overlay [name=newPassword]'));assert.match(await page.locator('#toast').textContent(),/密码已修改.*其他设备需要重新登录/);assert.equal((await other.request.get(base+'/api/state')).status(),401);assert.equal((await context.request.get(base+'/api/state')).status(),200);const latest=await loginOther(newPassword);assert.equal((await latest.request.get(base+'/api/state')).status(),200);});
  await check('persona search crosses folder boundaries, labels each source and clears back to its directory',async()=>{await route(page,'role-personas','folder-a');await page.locator('#rp-search').fill('共同关键词');await page.locator('#view .rp-card').filter({hasText:'共同关键词乙'}).waitFor();assert.equal(await page.locator('#view .rp-card').count(),3);for(const folder of ['故事目录','旅行目录','未分类'])assert.match(await page.locator('#view .rp-cards').textContent(),new RegExp('文件夹：'+folder));await shot(page,'search-'+skin+'-'+width+'.png');await page.locator('#view .rp-card-open').filter({hasText:'共同关键词乙'}).click();await page.locator('#view[data-route=role-persona-detail]').waitFor();assert.match(await page.locator('#view .rp-prompt').textContent(),/旅行角色正文/);await page.locator('#view [data-action=back]').click();await page.locator('#rp-search').waitFor();assert.equal(await page.locator('#rp-search').inputValue(),'共同关键词');await page.locator('#rp-search').fill('');assert.equal(await page.locator('#view .rp-card').count(),1);assert.match(await page.locator('#view .rp-cards').textContent(),/共同关键词甲/);});
  await check('new friend automatic moments defaults off and submits true or false booleans',async()=>{for(const checked of [false,true]){await route(page,'new-friends');await page.locator('[data-action=add-role]').click();assert.equal(await page.locator('#overlay [name=momentsAutoEnabled]').isChecked(),false);await page.locator('#overlay [name=name]').fill(checked?'明确开启的隔离好友':'默认关闭的隔离好友');await page.locator('#overlay [name=momentsAutoEnabled]').setChecked(checked);const align=await page.locator('#overlay [name=momentsAutoEnabled]').evaluate(el=>{const a=el.getBoundingClientRect(),b=el.previousElementSibling.getBoundingClientRect();return {x:a.left-b.right,y:Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2)};});assert.ok(align.x>=0&&align.y<3);await shot(page,'new-friend-'+skin+'-'+width+'.png');await page.locator('#overlay .modal-submit').click();await page.waitForFunction(()=>!document.querySelector('#overlay [name=momentsAutoEnabled]'));const sent=requests.filter(request=>request.path==='/api/action'&&request.body?.type==='role.save').at(-1);assert.equal(sent.body.payload.momentsAutoEnabled,checked);const state=await page.evaluate(()=>window.Pipi.getState());assert.equal(state.roles.at(-1).momentsAutoEnabled,checked);assert.equal(state.roles.find(role=>role.id===roleId).momentsAutoEnabled,true);if(checked)await page.evaluate(id=>window.Pipi.act('role.save',{id,momentsAutoEnabled:false}),state.roles.at(-1).id);}});
  await check('moments keeps its management entry and returns to Discover in one step after switching viewpoints', async () => {
    await route(page, 'discover');
    await page.locator('#view [data-action=moments]').click();
    assert.equal(await page.locator('#view .topbar [data-action=compose-moment]').count(), 1);
    const manager = page.locator('#view .topbar [data-action=moments-settings]');
    const filter = page.locator('#moment-role-filter');
    await manager.click();
    assert.equal(await page.locator('#moment-generate').textContent(), '邀请角色发动态');
    await shot(page, 'moments-'+skin+'-'+width+'.png');
    await filter.locator('..').locator('.pipi-picker-trigger').click();
    await page.locator('.pipi-picker-option').filter({hasText:'原有隔离好友的可见动态'}).click();
    await filter.waitFor({state:'detached'});
    await manager.click();
    assert.equal(await filter.inputValue(), roleId);
    await filter.locator('..').locator('.pipi-picker-trigger').click();
    await page.locator('.pipi-picker-option').filter({hasText:'我的朋友圈'}).click();
    await filter.waitFor({state:'detached'});
    await page.locator('#view .topbar [data-action=back]').click();
    await page.locator('#view[data-route=discover]').waitFor();
  });
  await check('recently mentioned archive is shown first and restores only on the explicit button',async()=>{await page.evaluate(async roleId=>{await window.PipiEngine.refreshConfig();window.Pipi.showView('role-config',roleId);},roleId);await page.locator('[data-life-root]').waitFor();await page.locator('[data-life-category=memory]').click();await page.locator('[data-life-panel=memory] [data-mem-status=archived]').click();await page.locator('[data-life-memory-id=recent-archive]').waitFor();const cards=await page.locator('[data-life-panel=memory] [data-life-memory-id]').evaluateAll(elements=>elements.map(el=>({id:el.dataset.lifeMemoryId,text:el.textContent})));assert.equal(cards[0].id,'recent-archive');assert.match(cards[0].text,/最近聊到过/);const before=await page.evaluate(roleId=>window.Pipi.api('/api/engine/memory/state?status=archived&roleId='+roleId),roleId);assert.equal(before.cards.find(card=>card.id==='recent-archive').status,'archived');await page.locator('[data-life-memory-id=recent-archive] summary').click();await page.locator('[data-life-memory-id=recent-archive] [data-lm-restore]').scrollIntoViewIfNeeded();await shot(page,'archive-'+skin+'-'+width+'.png');await page.locator('[data-life-memory-id=recent-archive] [data-lm-restore]').click();await page.waitForFunction(()=>!document.querySelector('[data-life-memory-id=recent-archive]'));const after=await page.evaluate(roleId=>window.Pipi.api('/api/engine/memory/state?status=active&roleId='+roleId),roleId);assert.ok(after.cards.some(card=>card.id==='recent-archive'));});
  await check('clear and delete confirmations explain automatic returns and retained wallet records',async()=>{await route(page,'chat-info',roleId);await page.locator('[data-action=clear-conversation]').click();assert.match(await page.locator('#alert-description').textContent(),/未领取的红包和转账会自动退回.*款项记录保留/);await close(page);await route(page,'contact-settings',roleId);await page.locator('[data-action=delete-role]').click();assert.match(await page.locator('#alert-description').textContent(),/转账和红包记录保留在零钱明细里.*未领取的款项会自动退回/);assert.doesNotMatch(await page.locator('#alert-description').textContent(),/删除.*转账和红包明细/);await close(page);assert.equal(await page.evaluate(()=>window.Pipi.getState().roles.length),3);});
  await check('current server warns only for low storage and once per day',async()=>{
    await page.evaluate(()=>{localStorage.removeItem('pipi.storage-low.warning-day');window.Pipi.toast('空间充足');window.PipiMessageLimit.check({messages:{length:500001},settings:{timezone:'Asia/Shanghai'}});});
    assert.equal(await page.locator('#toast').textContent(),'空间充足');
    await page.evaluate(()=>{window.PipiMessageLimit.storage(true);window.PipiMessageLimit.check(window.Pipi.getState());});
    assert.match(await page.locator('#toast').textContent(),/存储空间快满/);
    await page.reload();await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
    await page.evaluate(()=>{window.Pipi.toast('隔离刷新');window.PipiMessageLimit.storage(true);window.PipiMessageLimit.check(window.Pipi.getState());});
    assert.equal(await page.locator('#toast').textContent(),'隔离刷新');
  });
  assert.deepEqual(errors,[]);
 }catch(error){await page.screenshot({path:path.join(out,'failure-'+skin+'-'+width+'.png')});console.error((await page.locator('body').innerText()).slice(-1100));throw error;}finally{await Promise.all(others.map(other=>other.close()));await context.close();await app.close();await fs.writeFile(path.join(out,'results.json'),JSON.stringify({results,errors},null,2));}
}
async function firstSetup(){
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-first-setup-ui-'));
 const app=createApp({host:'127.0.0.1',port:0,dataDir,trustProxy:'loopback'});
 await app.listen();
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[],setups=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{if(new URL(request.url()).pathname==='/api/setup')setups.push(Object.keys(request.postDataJSON()).sort());});
 const fields=()=>page.locator('#auth-form input').evaluateAll(inputs=>inputs.map(input=>input.name));
 try{
  await page.goto('http://127.0.0.1:'+app.server.address().port);
  await page.locator('#dismiss-notice').click();
  await page.locator('#dismiss-notice').waitFor({state:'detached'});
  assert.deepEqual(await fields(),['displayName','password','confirmPassword']);
  await shot(page,'first-setup-390.png');
  await page.locator('[name=displayName]').fill('首次使用隔离用户');
  await page.locator('[name=password]').fill(password);
  await page.locator('[name=confirmPassword]').fill(newPassword);
  await page.locator('#auth-form [type=submit]').click();
  await page.getByText('两次输入的密码不一致',{exact:true}).waitFor();
  assert.equal(setups.length,0);
  await page.locator('[name=confirmPassword]').fill(password);
  await page.locator('#auth-form [type=submit]').click();
  await page.locator('#view[data-route=chats]').waitFor();
  assert.deepEqual(setups,[['displayName','password']]);
  await context.clearCookies();
  await page.reload();
  await page.locator('#auth-form [name=password]').waitFor();
  assert.deepEqual(await fields(),['password']);
  await page.locator('[name=password]').fill(password);
  await page.locator('#auth-form [type=submit]').click();
  await page.locator('#view[data-route=chats]').waitFor();
  assert.equal(setups.length,1);
  assert.deepEqual(errors,[]);
  results.push({width:390,name:'first setup submits only name and password and later login only asks for password',passed:true});
  console.log('PASS first setup and login');
 }finally{
  await context.close();
  await app.close();
  await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  await fs.writeFile(path.join(out,'results.json'),JSON.stringify({results,errors},null,2));
 }
}
(async()=>{await fs.mkdir(out,{recursive:true});browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});if(!visualOnly&&!warningOnly)await firstSetup();if(!process.argv.includes('--setup-only')){for(const skin of ['classic','waterdrop'])for(const size of [[390,844],[1280,900]])await run(...size,skin);if(!visualOnly&&!warningOnly)await run(390,844,'classic',true);}console.log(JSON.stringify({passed:results.length,out}));})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();});
