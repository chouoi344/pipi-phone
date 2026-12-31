// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createApp}=require('../server.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const MS=require('../lib/engine/memory-store.cjs'),Models=require('../lib/engine/models.cjs');

async function fixture(t,{embedding=false,beforeClose}={}){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'audit59-memory-')),s=S.initial();
  S.apply(s,'role.save',{name:'记忆测试',outreachEnabled:false,momentsAutoEnabled:false});
  const roleId=s.roles[0].id;
  R.apply(s,'memory',{enabled:true,useEmbedding:embedding});
  if(embedding)s.settings.ai.assign.embedding='test-only';
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[]});
  t.after(async()=>{
    await beforeClose?.();
    await app.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dataDir),/^audit59-memory-\w{6}$/);
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
  const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:randomUUID()})});
  assert.equal(setup.status,200);
  const cookie=setup.headers.get('set-cookie').split(';')[0],csrf=(await setup.json()).csrfToken;
  async function request(url,body,status=200){
    const raw=typeof body==='string'||body instanceof Blob;
    const result=await fetch(origin+url,{method:body===undefined?'GET':'POST',
      headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':raw?'application/octet-stream':'application/json'},
      body:raw?body:JSON.stringify(body)});
    assert.equal(result.status,status,url);
    return result.json();
  }
  const transfer=(mode,body,params={},status)=>request('/api/engine/memory/import?'+new URLSearchParams({roleId,mode,...params}),body,status);
  async function checkExport(expected){
    const out=await request('/api/engine/memory/export?roleId='+roleId);
    assert.equal(out.memory_count,expected.length);
    assert.deepEqual(out.memories.map(m=>m.content).sort(),[...expected].sort());
  }
  return {origin,cookie,roleId,request,transfer,checkExport,dataDir};
}

const oversized='长'.repeat(12000)+'这段结尾会丢失';
test('04 超限正文在预览和执行都指出记录位置，整批不写入，边界正文原样导出',async t=>{
  const {transfer,checkExport}=await fixture(t);
  const limit='长'.repeat(11998)+'🌕';
  const original=[limit,'保留\n第二行','字'.repeat(11999)];
  await transfer('execute',JSON.stringify([{content:limit},...original.slice(1)]));
  await checkExport(original);
  for(const [format,body,line] of [
    ['json',JSON.stringify([{content:oversized}]),1],
    ['json',JSON.stringify(['不能部分入库',oversized]),2],
    ['json',JSON.stringify([{text:limit+'多'}]),1],
    ['json',JSON.stringify([limit+' ']),1],
    ['json',JSON.stringify([{content:' '+limit}]),1],
    ['csv','content\n不能部分入库\n'+oversized,3]
  ]){
    for(const mode of ['preview','execute']){
      const result=await transfer(mode,body,{format},400);
      assert.match(result.error,new RegExp('第 '+line+' 条记录.*12000'));
    }
    await checkExport(original);
  }
});

test('19 保留小数、长前缀和符号差异，仅跳过同批及已存的整条重复内容',async t=>{
  const {transfer,checkExport}=await fixture(t);
  const prefix='用户说自己从前的经历很难忘'.repeat(15);
  const original=['小狗体重1.25公斤','小狗体重12.5公斤',prefix+'以后学中文',prefix+'以后学日文','A B','AB','ab','！'];
  const body=JSON.stringify([...original,original[0],original[2]].map(content=>({content})));
  assert.equal((await transfer('preview',body)).preview.validCount,original.length+2);
  const first=(await transfer('execute',body)).result;
  assert.equal(first.skippedDuplicateCount,2);
  assert.equal(first.importedCount,original.length);
  await checkExport(original);
  assert.equal((await transfer('execute',body)).result.skippedDuplicateCount,original.length+2);
  await checkExport(original);
});

const collisions=[
  {persona_id:'工作::蓝',session_id:'甲',content:'第一组'},
  {persona_id:'工作',session_id:'蓝::甲',content:'第二组'},
  {content:'未命名'},
  {persona_id:'默认人设',session_id:'默认会话',content:'有名字'},
  {persona_id:'甲',session_id:'乙',content:'旧版分组'}
];
test('20 分隔符和缺省显示名不会合并分组，旧选择遇到歧义不扩大导入范围',async t=>{
  const {transfer,checkExport}=await fixture(t);
  const body=JSON.stringify(collisions);
  const {groups}=(await transfer('preview',body)).preview;
  assert.equal(groups.length,collisions.length);
  assert.equal(new Set(groups.map(g=>g.scopeKey)).size,collisions.length);
  for(const old of ['工作::蓝::甲','默认人设::默认会话']){
    await transfer('execute',body,{scopes:JSON.stringify([old])},400);
  }
  await checkExport([]);
  const expected=[];
  for(const row of collisions){
    const key=row.content==='旧版分组'?'甲::乙':groups.find(g=>g.sample===row.content).scopeKey;
    const {result}=await transfer('execute',body,{scopes:JSON.stringify([key])});
    assert.equal(result.importedCount,1);
    assert.equal(result.skippedFilterCount,collisions.length-1);
    expected.push(row.content);
    await checkExport(expected);
  }
});

test('06 两万组选择可随原文件上传，损坏或空选择不能转成全选',async t=>{
  const {transfer,checkExport}=await fixture(t);
  const rows=Array.from({length:MS.MAX_IMPORT_ENTRIES},(_,i)=>({session_id:'会话'+i,content:'记录'+i}));
  const file=JSON.stringify(rows);
  assert.equal((await transfer('preview',file)).preview.groups.length,rows.length);
  const mask='1'+'0'.repeat(rows.length-2)+'1';
  const {result}=await transfer('execute',new Blob([mask,'\n',file]),{scopes:'mask'});
  assert.equal(result.skippedFilterCount,rows.length-2);
  const originals=[rows[0].content,rows.at(-1).content];
  await checkExport(originals);
  const csv='persona_id,session_id,content\n工作::蓝,甲,周三\n工作,蓝::甲,周五';
  for(const prefix of ['','0\n','00\n','1x\n','111\n']){
    await transfer('execute',prefix+csv,{format:'csv',scopes:'mask'},400);
  }
  await checkExport(originals);
  await transfer('execute','01\n'+csv,{format:'csv',scopes:'mask'});
  await checkExport([...originals,'周五']);
});

for(const endpoint of ['engine','action']){
  test('16 '+endpoint+' 新建后按开关异步索引，只处理新卡并能换个说法查找',async t=>{
    const texts=[],pending=[];
    const memory=require('../lib/engine/modules/memory.cjs'),reindex=memory.reindexEdit;
    t.mock.method(memory,'reindexEdit',(...args)=>{
      const job=reindex(...args);
      pending.push(job);
      return job;
    });
    t.mock.method(Models,'embed',async(_s,text)=>{
      texts.push(text);
      return /钥匙|开门工具/.test(text)?[1,0]:[0,1];
    });
    const {roleId,dataDir,request,transfer}=await fixture(t,{embedding:true});
    const add=async content=>{
      const payload={roleId,content};
      if(endpoint==='engine')await request('/api/engine/memory',{...payload,action:'add',memoryType:'FACT',locked:true,importance:0.85});
      else await request('/api/action',{type:'memory.save',payload});
    };
    const settings=(enabled,useEmbedding)=>request('/api/engine/modules',{id:'memory',values:{enabled,useEmbedding}});
    await settings(true,false);
    await add('未开启向量');
    await settings(false,true);
    await add('未开启记忆');
    await settings(true,true);
    const target='住宅钥匙藏在阳台竹篮里';
    await add(target);
    const extras=Array.from({length:20},(_,i)=>({content:'春季去过景点'+i,locked:true,importance:0.85,created_at:Date.now()+i+100}));
    await transfer('execute',JSON.stringify(extras));
    const {cards}=await request('/api/engine/memory/state?roleId='+roleId+'&status=active&limit=50');
    assert.ok(cards.findIndex(c=>c.content===target)>=16);
    const id=cards.find(c=>c.content===target).id;
    await Promise.all(pending);
    const vectors=MS.getVectors(dataDir,null,cards.map(c=>c.id));
    const {cards:recall}=await request('/api/engine/memory',{roleId,action:'recall',query:'开门工具存放何处'});
    assert.deepEqual(vectors,{[id]:[1,0]});
    assert.equal(recall[0]?.content,target);
    assert.deepEqual(texts,[target,'开门工具存放何处']);
  });
}

const browserOptions={skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000};
async function browserFixture(t,width=390){
  let browser;
  const f=await fixture(t,{beforeClose:()=>browser?.close()}),{chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600,
    reducedMotion:'reduce',serviceWorkers:'block'});
  const at=f.cookie.indexOf('=');
  await context.addCookies([{url:f.origin,name:f.cookie.slice(0,at),value:f.cookie.slice(at+1)}]);
  await context.route('**/*',route=>new URL(route.request().url()).origin===f.origin?route.continue():route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(f.origin);
  await page.locator('#view[data-route=chats]').waitFor();
  return {...f,page};
}
const jsonFile=entries=>({name:'memory.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(entries))});
async function screenshot(page,name){
  if(!process.env.PIPI_AUDIT59_IMPORT_SHOTS)return;
  await page.locator('#toast.visible').waitFor({state:'detached'});
  await page.screenshot({path:path.join(process.env.PIPI_AUDIT59_IMPORT_SHOTS,name+'.png')});
}

test('04、20 桌面预览原位提示超限，重新选择后只导入勾选的特殊名称组',browserOptions,async t=>{
  const {page,roleId,checkExport}=await browserFixture(t,1280);
  await page.evaluate(id=>Pipi.showView('memories',id),roleId);
  await page.locator('#view [data-mem-tab=migrate]').click();
  const file=page.locator('#view #lm-import-file');
  await file.setInputFiles(jsonFile(['正常',{content:oversized}]));
  const alert=page.locator('#view .lm-import-error[role=alert]');
  assert.match(await alert.textContent(),/第 2 条记录.*12000/);
  assert.equal(await page.locator('#lm-import-exec-form').count(),0);
  await screenshot(page,'04-error');
  await file.setInputFiles(jsonFile(collisions.slice(0,2)));
  const choices=page.locator('#lm-import-exec-form .lm-scope-row');
  await choices.first().waitFor();
  assert.equal(await alert.count(),0);
  assert.equal(await choices.count(),2);
  await choices.first().click();
  await screenshot(page,'20-selection');
  await page.locator('#lm-import-exec-form [type=submit]').click();
  await page.locator('#lm-import-exec-form').waitFor({state:'detached'});
  await checkExport(['第二组']);
});

test('更换记忆文件时取消保留选择，解析失败立即撤销旧预览，重选成功只写入新文件',browserOptions,async t=>{
  const {page,roleId,checkExport,transfer}=await browserFixture(t,320);
  await transfer('execute',JSON.stringify(['原有记忆']));
  await page.evaluate(id=>Pipi.showView('memories',id),roleId);
  await page.locator('#view [data-mem-tab=migrate]').click();
  const file=page.locator('#view #lm-import-file'),form=page.locator('#lm-import-exec-form');
  const error=page.locator('#view .lm-import-error[role=alert]');
  const chooseA=async()=>{
    await file.setInputFiles({...jsonFile(['错误时不应导入的 A']),name:'A.json'});
    await form.waitFor();
  };
  await chooseA();
  await file.setInputFiles([]);
  assert.equal(await form.count(),1);
  assert.equal(await page.getByText(/已解析文件.*A\.json/).count(),1);
  await file.setInputFiles({name:'B.json',mimeType:'application/json',buffer:Buffer.from('{broken')});
  await error.waitFor();
  assert.equal(await form.count(),0);
  assert.equal(await page.getByText(/已解析文件.*A\.json/).count(),0);
  await screenshot(page,'replacement-invalid');
  await chooseA();
  await file.evaluate(input=>{
    const f=new File(['x'],'oversize.json');
    Object.defineProperty(f,'size',{value:128*1024*1024+1});
    Object.defineProperty(input,'files',{configurable:true,value:[f]});
    input.dispatchEvent(new Event('change',{bubbles:true}));
    delete input.files;
  });
  await error.waitFor();
  assert.match(await error.innerText(),/128 MB/);
  assert.equal(await form.count(),0);
  await checkExport(['原有记忆']);
  await file.setInputFiles({...jsonFile(['只有 C 应该新增']),name:'C.json'});
  await form.waitFor();
  await form.locator('[type=submit]').click();
  await form.waitFor({state:'detached'});
  await checkExport(['原有记忆','只有 C 应该新增']);
});

test('文件选择器还打开时发生同步，取消保留原文件，选择损坏文件撤销原预览',browserOptions,async t=>{
  const {page,request,roleId,checkExport}=await browserFixture(t);
  await page.evaluate(id=>Pipi.showView('memories',id),roleId);
  await page.locator('#view [data-mem-tab=migrate]').click();
  const form=page.locator('#view #lm-import-exec-form');
  const pick=page.locator('#view [data-engine-action=lm-pick-import]');
  const choose=async(pinned,file)=>{
    const opening=page.waitForEvent('filechooser');
    await pick.click();
    const chooser=await opening;
    const rev=await page.evaluate(()=>Pipi.getState().revision);
    await request('/api/action',{type:'conversation.pin',payload:{roleId,pinned}});
    await page.waitForFunction(old=>Pipi.getState().revision>old,rev);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await chooser.setFiles(file);
  };
  await page.locator('#view #lm-import-file').setInputFiles({...jsonFile(collisions.slice(0,2)),name:'A.json'});
  await form.waitFor();
  await form.locator('[name=importScope]').first().uncheck();
  await choose(true,[]);
  assert.equal(await page.getByText(/已解析文件.*A\.json/).count(),1);
  assert.deepEqual(await form.locator('[name=importScope]').evaluateAll(inputs=>inputs.map(x=>x.checked)),[false,true]);
  await choose(false,{name:'B.json',mimeType:'application/json',buffer:Buffer.from('{bad')});
  await page.locator('#view .lm-import-error[role=alert]').waitFor();
  assert.equal(await form.count(),0);
  await checkExport([]);
  await screenshot(page,'while-picker-open');
  await choose(true,{...jsonFile(['只导入最后所选文件']),name:'C.json'});
  await form.locator('[type=submit]').click();
  await form.waitFor({state:'detached'});
  await checkExport(['只导入最后所选文件']);
});

test('切换好友后迟到的旧文件预览不能替换新好友的记忆，也不串写原好友',browserOptions,async t=>{
  const {page,roleId,request,checkExport}=await browserFixture(t);
  const other=await page.evaluate(async()=>{
    await Pipi.act('role.save',{name:'另一位记忆好友',outreachEnabled:false,momentsAutoEnabled:false});
    return Pipi.getState().roles.find(row=>row.name==='另一位记忆好友').id;
  });
  const show=async id=>{
    await page.evaluate(value=>Pipi.showView('memories',value),id);
    await page.locator('#view [data-mem-tab=migrate]').click();
  };
  await show(roleId);
  let release,started;
  const pause=new Promise(resolve=>{release=resolve;}),waiting=new Promise(resolve=>{started=resolve;});
  await page.route('**/api/engine/memory/import?mode=preview*',async route=>{
    const response=await route.fetch();
    started();await pause;
    await route.fulfill({response});
  },{times:1});
  const file=page.locator('#lm-import-file'),form=page.locator('#lm-import-exec-form');
  try{
    await file.setInputFiles({...jsonFile(['好友甲的旧预览']),name:'first.json'});
    await waiting;
    await show(other);
    await file.setInputFiles({...jsonFile(['只导入好友乙']),name:'second.json'});
    await form.waitFor();
  }finally{release();}
  await page.waitForResponse(r=>r.url().includes('/api/engine/memory/import?mode=preview'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.getByText(/已解析文件.*second\.json/).count(),1);
  await form.locator('[type=submit]').click();
  await form.waitFor({state:'detached'});
  await checkExport([]);
  const exported=await request('/api/engine/memory/export?roleId='+other);
  assert.deepEqual(exported.memories.map(m=>m.content),['只导入好友乙']);
});

test('同步重绘不丢失导入预览、归档选项和分组，写入中不能重复点',browserOptions,async t=>{
  const {page,request,roleId,checkExport}=await browserFixture(t);
  await page.evaluate(id=>Pipi.showView('memories',id),roleId);
  await page.locator('#view [data-mem-tab=migrate]').click();
  const file=page.locator('#view #lm-import-file'),form=page.locator('#view #lm-import-exec-form');
  const rows=form.locator('[name=importScope]'),archived=form.locator('[name=includeArchived]');
  const button=page.locator('#view [data-engine-action=lm-pick-import]'),submit=form.locator('[type=submit]');
  // Let the server trigger the same unsolicited redraw as another logged-in client.
  async function sync(pinned){
    const rev=await page.evaluate(()=>Pipi.getState().revision);
    await request('/api/action',{type:'conversation.pin',payload:{roleId,pinned}});
    await page.waitForFunction(old=>Pipi.getState().revision>old,rev);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  let writes=0;
  async function hold(mode,work){
    let release,started;
    const paused=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{started=resolve;});
    await page.route('**/api/engine/memory/import?mode='+mode+'*',async route=>{
      const res=await route.fetch();started();await paused;await route.fulfill({response:res});
    },{times:1});
    try{await work(ready);}finally{release();}
  }
  page.on('request',req=>{if(req.url().includes('/api/engine/memory/import?mode=execute'))writes++;});
  await hold('preview',async ready=>{
    await file.setInputFiles(jsonFile(collisions.slice(0,2)));await ready;
    await sync(true);
    assert.equal(await button.isDisabled(),true);
    assert.equal(await form.count(),0);
  });
  await form.waitFor();
  await rows.first().uncheck();await archived.check();
  await page.locator('#view .section-title').last().click();
  await sync(false);
  const selection=()=>form.locator('input').evaluateAll(items=>items.map(item=>item.checked));
  assert.deepEqual(await selection(),[false,true,true]);
  await hold('execute',async ready=>{
    await submit.click();await ready;
    await sync(true);
    assert.deepEqual(await selection(),[false,true,true]);
    assert.equal(await submit.isDisabled(),true);
    assert.equal(await button.isDisabled(),true);
    assert.equal(await rows.first().isDisabled(),true);
    await form.evaluate(el=>el.requestSubmit());
    await screenshot(page,'memory-writing');
  });
  await form.waitFor({state:'detached'});
  assert.equal(writes,1);
  await checkExport(['第二组']);
});

test('损坏记忆文件报错前后页面重绘都不会恢复旧文件或吞掉提示',browserOptions,async t=>{
  const {page,roleId,checkExport}=await browserFixture(t,320);
  await page.evaluate(id=>Pipi.showView('memories',id),roleId);
  await page.locator('#view [data-mem-tab=migrate]').click();
  const file=page.locator('#view #lm-import-file'),form=page.locator('#lm-import-exec-form');
  const alert=page.locator('#view .lm-import-error[role=alert]');
  await file.setInputFiles(jsonFile(['旧文件']));await form.waitFor();
  await page.route('**/api/engine/memory/import?mode=preview*',async route=>{
    const response=await route.fetch();
    await page.evaluate(()=>Pipi.refresh());
    await route.fulfill({response});
  },{times:1});
  await file.setInputFiles({name:'new.json',mimeType:'application/json',buffer:Buffer.from('{bad')});
  await alert.waitFor();const message=await alert.innerText();
  await page.evaluate(()=>Pipi.refresh());
  assert.equal(await form.count(),0);
  assert.ok(message);assert.equal(await alert.innerText(),message);
  await checkExport([]);
});

test('从好友配置导入时失败可重试，勾选范围和已有记忆保持不变',browserOptions,async t=>{
  const {page,roleId,checkExport,transfer}=await browserFixture(t);
  await transfer('execute',JSON.stringify(['已有记忆']));
  const view=page.locator('#view');
  await view.locator('[data-open-chat="'+roleId+'"]').click();
  await view.locator('[data-action=chat-details]').click();
  await view.locator('[data-action=open-role-config]').click();
  await view.locator('[data-life-field=name]').waitFor();
  await view.locator('[data-life-category=memory]').click();
  await view.locator('[data-lm-manage]').click();
  await page.getByText('导入与备份',{exact:true}).last().click();
  const file=view.locator('#lm-import-file'),form=view.locator('#lm-import-exec-form');
  await file.setInputFiles(jsonFile(collisions.slice(0,2)));
  await form.locator('[name=importScope]').first().uncheck();
  const submit=form.locator('[type=submit]');
  const requests=[];
  await page.route('**/api/engine/memory/import?mode=execute*',route=>{
    requests.push(route.request().postDataBuffer().toString().split('\n')[0]);
    return requests.length===1?route.fulfill({status:400,json:{error:'隔离测试，未写入'}}):route.continue();
  });
  await submit.click();
  await page.locator('#toast').filter({hasText:'隔离测试，未写入'}).waitFor();
  await checkExport(['已有记忆']);
  await page.evaluate(()=>Pipi.refresh());
  assert.equal(await form.locator('[name=importScope]').first().isChecked(),false);
  assert.equal(await form.locator('[name=importScope]').last().isChecked(),true);
  assert.equal(await submit.isEnabled(),true);
  await screenshot(page,'memory-retry');
  await submit.click();
  await view.locator('[data-life-panel="memory"] #lm-search-input').waitFor();
  await view.getByText('第二组',{exact:true}).first().waitFor();
  assert.deepEqual(requests,['01','01']);
  await checkExport(['已有记忆','第二组']);
});

test('甲的写入回执晚到时保留乙的文件和选择，各自只写入所选记忆',browserOptions,async t=>{
  const {page,roleId,checkExport,request}=await browserFixture(t);
  const other=await page.evaluate(async()=>{
    await Pipi.act('role.save',{name:'乙好友',outreachEnabled:false,momentsAutoEnabled:false});
    return Pipi.getState().roles.find(row=>row.name==='乙好友').id;
  });
  const form=page.locator('#view #lm-import-exec-form'),file=page.locator('#view #lm-import-file');
  const select=async(id,filename,rows)=>{
    await page.evaluate(id=>Pipi.showView('memories',id),id);
    await page.locator('#view [data-mem-tab=migrate]').click();
    await file.setInputFiles({...jsonFile(rows),name:filename});
    await form.waitFor();
  };
  await select(roleId,'a.json',['甲的记忆']);
  let release,started;
  const pending=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{started=resolve;});
  await page.route('**/api/engine/memory/import?mode=execute*',async route=>{
    const response=await route.fetch();started();await pending;await route.fulfill({response});
  },{times:1});
  const received=page.waitForResponse(r=>r.url().includes('/api/engine/memory/import?mode=execute'));
  try{
    await form.locator('[type=submit]').click();
    await ready;
    await select(other,'b.json',collisions.slice(0,2));
    await form.locator('[name=importScope]').first().uncheck();
  }finally{release();}
  await (await received).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.evaluate(()=>Pipi.refresh());
  assert.equal(await page.locator('#view').getByText(/已解析文件.*b\.json/).count(),1);
  assert.equal(await form.locator('[name=importScope]').first().isChecked(),false);
  await form.locator('[type=submit]').click();await form.waitFor({state:'detached'});
  await checkExport(['甲的记忆']);
  const exported=await request('/api/engine/memory/export?roleId='+other);
  assert.deepEqual(exported.memories.map(row=>row.content),['第二组']);
});

test('06 浏览器全选和大量部分勾选均能写入，导出逐条一致',browserOptions,async t=>{
  const {page,roleId,checkExport}=await browserFixture(t);
  const rows=Array.from({length:230},(_,i)=>({persona_id:'第一位朋友',session_id:'会话编号'+i,content:'每条记忆内容'+i}));
  const expected=[];
  for(const all of [true,false]){
    await page.evaluate(id=>Pipi.showView('memories',id),roleId);
    await page.locator('#view [data-mem-tab=migrate]').click();
    const file=page.locator('#view #lm-import-file');
    if(!all){
      for(const row of rows)row.content+='（部分）';
      rows.push({...rows.at(-1),content:'同组的第二条'});
    }
    await file.setInputFiles(jsonFile(rows));
    const boxes=page.locator('#lm-import-exec-form [name=importScope]');
    await boxes.first().waitFor();
    assert.equal(await boxes.count(),230);
    if(!all){
      await boxes.nth(1).uncheck();
      await screenshot(page,'06-selection');
    }
    const sent=page.waitForResponse(r=>r.url().includes('/api/engine/memory/import?')&&!r.url().includes('mode=preview'));
    await page.locator('#lm-import-exec-form [type=submit]').click();
    const response=await sent,url=new URL(response.url());
    t.diagnostic('all='+all+' HTTP '+response.status()+' path bytes='+Buffer.byteLength(url.pathname+url.search));
    assert.equal(response.status(),200);
    assert.ok(url.search.length<512);
    const chosen=rows.filter(row=>all||row.session_id!=='会话编号0');
    assert.equal((await response.json()).result.importedCount,chosen.length);
    expected.push(...chosen.map(row=>row.content));
    await checkExport(expected);
    await page.locator('#lm-import-exec-form').waitFor({state:'detached'});
  }
});

test('05 导入读取迟到不覆盖新建世界书，离开和重选后旧结果作废',browserOptions,async t=>{
  const {page}=await browserFixture(t);
  const show=()=>page.evaluate(()=>Pipi.showView('worldbooks'));
  await show();
  const choose=name=>page.locator('#view #wb-import-file').setInputFiles(jsonFile({name,entries:[{key:['月'],content:'月光'}]}));
  const delay=async()=>{
    await page.evaluate(()=>{
      const original=File.prototype.text;
      File.prototype.text=function(){
        File.prototype.text=original;
        return new Promise((resolve,reject)=>{window.releaseRead=()=>original.call(this).then(resolve,reject);});
      };
    });
    await choose('月亮');
  };
  const release=()=>page.evaluate(()=>window.releaseRead());
  const title=page.locator('#overlay .modal-header h3'),name=page.locator('#overlay [name=name]');
  const description=page.locator('#overlay [name=description]');
  await delay();
  await page.locator('#view [data-wb-action=create-book]').click();
  await name.fill('未保存的电脑草稿');
  await description.fill('新书内容');
  await release();
  assert.equal(await title.textContent(),'新建世界书');
  assert.equal(await name.inputValue(),'未保存的电脑草稿');
  assert.equal(await description.inputValue(),'新书内容');
  await screenshot(page,'05-draft');
  await page.locator('#overlay [data-close]').click();
  await title.waitFor({state:'detached'});
  await delay();
  await page.evaluate(()=>Pipi.showView('chats'));
  await release();
  assert.equal(await title.count(),0);
  await show();
  await delay();
  await page.evaluate(()=>PipiWorldbooks.reset());
  await release();
  assert.equal(await title.count(),0);
  await delay();
  await choose('星星');
  await title.waitFor();
  await release();
  assert.equal(await title.textContent(),'确认导入世界书');
  assert.equal(await name.inputValue(),'星星');
});
