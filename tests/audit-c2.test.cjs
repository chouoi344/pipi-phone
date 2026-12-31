// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),WB=require('../lib/engine/worldbook.cjs');
const Patterns=require('../public/worldbook-patterns.js'),Pipeline=require('../lib/engine/pipeline.cjs');
const native=entries=>({format:'pipi-worldbook',version:1,book:{name:'原生世界书',entries}});
const tavern=entries=>({name:'酒馆世界书',entries:Object.fromEntries(entries.map((entry,i)=>[i,entry]))});
const card=entries=>({data:{character_book:{name:'角色卡',entries}}});
const limitText='风'.repeat(19999)+'尾';
const many=()=>[{content:' \n '},...Array.from({length:200},(_,i)=>({title:'词条'+i,content:'正文'+i}))];
for(const format of [native,tavern,card]){
  test('C2 F-04 '+format.name+' selects the first 200 usable rows, reports skips and preserves entry-only text',()=>{
    const data=format([...many(),null,{content:[]},{entry:'超出名额'}]),before=structuredClone(data);
    const preview=Patterns.preflightImport(data),parsed=WB.parseImport(JSON.stringify(data));
    assert.deepEqual(data,before);
    assert.equal(preview.entries.length,200);assert.equal(parsed.entries.at(-1).content,'正文199');
    assert.deepEqual(parsed.entries.map(row=>row.content),preview.entries.map(row=>row.content));
    assert.deepEqual(parsed.skipped,{empty:1,invalid:2,overLimit:1});assert.deepEqual(parsed.skipped,preview.skipped);
    const s=S.initial();
    S.apply(s,'worldbook.import',{data:format([{entry:'  只有备用字段\n'},{content:limitText,entry:'不用备用字段',constant:true}])});
    const entries=s.worldbooks[0].entries;
    assert.equal(entries[0].content,'  只有备用字段\n');assert.equal(entries[0].enabled,false);
    assert.equal(entries[1].content,limitText);assert.equal(entries[1].enabled,true);
    assert.equal('skipped' in s.worldbooks[0],false);
  });
  test('C2 F-04 '+format.name+' rejects empty input and 20001 characters atomically, keeping earlier books',()=>{
    const s=S.initial();S.apply(s,'worldbook.save',{name:'先前的书'});const before=structuredClone(s.worldbooks);
    for(const [data,expected] of [
      [format([]),/没有可导入/],
      [format([null,[],{},false,{content:'  \0 '},{entry:{}}]),/没有可导入/],
      [format([{content:'第一条'},{entry:limitText+'末'}]),/第 2 条.*20000/],
      [format([{content:limitText+'末'}]),/20000/]
    ]){
      assert.throws(()=>Patterns.preflightImport(data),expected);
      assert.throws(()=>S.apply(s,'worldbook.import',{raw:JSON.stringify(data)}),expected);
      assert.deepEqual(s.worldbooks,before);
    }
  });
}

test('C2 F-04 old regex cards remain usable and invalid patterns cannot partly create a book',()=>{
  const s=S.initial();
  S.apply(s,'worldbook.import',{raw:tavern([{key:['/风(筝|车)/gi'],entry:'命中设定'}])});
  const first=s.worldbooks[0],before=structuredClone(first);
  assert.equal(first.entries[0].matchMode,'regex');assert.deepEqual(first.entries[0].keys,['/风(筝|车)/i']);
  const bad=native([{content:'有效'},{content:'错误',matchMode:'regex',keys:['[坏']}]);
  assert.throws(()=>Patterns.preflightImport(bad),/第 2 条.*正则/);
  assert.throws(()=>S.apply(s,'worldbook.import',{raw:bad}),/第 2 条.*正则/);
  assert.throws(()=>Patterns.preflightImport(card([{entry:'错误',keys:['/([/gi']}])),/第 1 条.*正则/);
  const mixed=Patterns.preflightImport(tavern([{entry:'混合',key:['/abc/g','普通'],keysecondary:['x'],selective:false}])).entries[0];
  assert.equal(mixed.matchMode,'contains');assert.deepEqual(mixed.keys,['/abc/g','普通']);assert.deepEqual(mixed.secondaryKeys,[]);
  assert.deepEqual(s.worldbooks,[before]);
  S.apply(s,'worldbook.import',{raw:WB.exportBook(first)});
  assert.deepEqual(WB.exportBook(s.worldbooks[1]).book,WB.exportBook(first).book);
});

const image='/api/media/'+'a'.repeat(64)+'.png';
const only={type:'image',content:image,meta:{caption:'蓝风筝'}};
const both={type:'text',content:'挂图',meta:{image,caption:'蓝风筝'}};
const voice={type:'voice',content:'[语音]',meta:{transcript:'纸船',audio:'/api/media/secret.wav',voiceEmotion:'隐藏词'}};
const sticker={type:'image',content:image,meta:{stickerId:'贴图编号',caption:'过时转述',
  stickerSemantic:{meaning:'开心',tags:['大笑'],usage:'庆祝',description:'挥手',visibleText:'干杯'}}};
const bundle=(...entries)=>({type:'forward',content:'转发标题',meta:{entries}});
function fixture(){
  const s=S.initial();S.apply(s,'role.save',{name:'隔离好友',outreachEnabled:false,momentsAutoEnabled:false});
  const words=['蓝风筝','挂图','纸船','开心','大笑','庆祝','挥手','干杯','过时转述','media','secret','base64',
    '隐藏词','转发标题','贴图编号','上周','手写','语音','未转写','标签','场景','图中文字'];
  S.apply(s,'worldbook.save',{name:'语义测试',entries:words.map(word=>({title:word,keys:[word],content:'设定_'+word}))});
  const role=s.roles[0],lookup=(...messages)=>WB.resolveForRole(s,role.id,{messages}).matched.map(row=>row.entry.title).sort();
  return {s,role,lookup};
}
test('C2 F-24 text, captions, nested forwards, voice, stickers and quotes use semantic text only',()=>{
  const {s,lookup}=fixture();
  assert.deepEqual(lookup(only),['蓝风筝']);assert.deepEqual(lookup(both),['挂图','蓝风筝'].sort());
  const nested=bundle(bundle(bundle(both,voice),sticker),{type:'image',content:'data:image/png;base64,secret'});
  const expected=['蓝风筝','挂图','纸船','开心','大笑','庆祝','挥手','干杯'];
  assert.deepEqual(lookup(nested),expected.sort());
  const model=Pipeline.render(s,nested,false).content;
  for(const word of ['蓝风筝','挂图','纸船','开心'])assert.ok(model.includes(word),word);
  assert.doesNotMatch(model,/标签：|场景：|图中文字：|media|base64|secret|过时转述|转发标题/);
  const reply=quote=>({type:'text',content:'手写',meta:{quote}});
  assert.deepEqual(lookup(reply({type:'image',image,content:'[图片]',caption:'蓝风筝'})),['手写','蓝风筝'].sort());
  assert.deepEqual(lookup(reply({type:'voice',content:'[语音]',transcript:'纸船'})),['手写','纸船'].sort());
  const quotedImage=reply({type:'image',image,content:'[图片]',caption:'🎐'.repeat(53)+'蓝风筝隐藏词'});
  assert.deepEqual(lookup(quotedImage),['手写','蓝风筝'].sort());
  const quotedText=Pipeline.render(s,quotedImage,false).content;
  assert.match(quotedText,/蓝风筝/);assert.doesNotMatch(quotedText,/隐藏词/);
  assert.deepEqual(lookup(reply({type:'text',content:'上周',unavailable:'recalled'})),['手写']);
  assert.deepEqual(lookup({type:'voice',content:'[语音]'}),[]);
  assert.deepEqual(lookup({type:'text',content:'手写 '+image+' data:image/png;base64,secret https://host.invalid/media/secret.png'}),['手写']);
  assert.deepEqual(lookup({type:'text',content:'media'}),['media']);
  const legacy=bundle({content:'手写'},{content:image},{content:'data:image/png;base64,secret'});
  assert.deepEqual(lookup(legacy),['手写']);
  assert.doesNotMatch(Pipeline.render(s,legacy,false).content,/media|secret|base64/);
});
test('C2 F-24 stored sticker meaning, expired caption and suppressed or recalled content',()=>{
  const {s,lookup}=fixture(),stickers=require('../lib/engine/stickers.cjs');
  s.stickerSemantics={[stickers.key(image)]:{status:'ready',meaning:'开心',tags:['挥手']}};
  assert.deepEqual(lookup({type:'image',content:image,meta:{stickerId:'贴图编号'}}),['开心','挥手'].sort());
  assert.deepEqual(lookup({type:'image',content:'',meta:{expired:{kind:'image'},caption:'蓝风筝'}}),['蓝风筝']);
  const recalled=bundle({...only,unavailable:'deleted'},{...both,meta:{...both.meta,kind:'recalled'}},
    {...voice,meta:{...voice.meta,recalledBy:'assistant'}},{type:'text',content:'隐藏词',sender:'system'});
  assert.deepEqual(lookup(recalled),[]);assert.doesNotMatch(Pipeline.render(s,recalled,false).content,/蓝风筝|挂图|纸船|隐藏词/);
  assert.deepEqual(lookup({type:'text',sender:'assistant',content:'<think>隐藏词</think>手写'}),['手写']);
});
test('C2 F-24 one bundle consumes one scan slot, with a 3-level/100-item traversal bound',()=>{
  const {s,lookup}=fixture(),old={type:'text',content:'上周'};
  const grouped=bundle(bundle(only,voice),{type:'text',content:'手写'});
  s.settings.worldbook.scanDepth=1;
  assert.deepEqual(lookup(old,grouped),['蓝风筝','纸船','手写'].sort());
  s.settings.worldbook.scanDepth=2;
  assert.deepEqual(lookup(old,grouped),['蓝风筝','纸船','手写','上周'].sort());
  assert.deepEqual(lookup(old,grouped,{type:'image',content:image}),['蓝风筝','纸船','手写'].sort());
  assert.deepEqual(lookup(bundle(bundle(bundle(bundle(only))))),[]);
  assert.deepEqual(lookup(bundle(...Array(100).fill({type:'image',content:image}),only)),[]);
});

test('C2 F-24 preview and the actual prepared request use the same stored caption, with no extra model call',async t=>{
  const {s,role}=fixture();
  const target=S.message(s,role,'user',both.content,'text',{meta:{...both.meta}});
  const config={id:'mock',model:'test-main',kind:'chat',capabilities:['text'],maxContextTokens:16384};
  t.mock.method(require('../lib/engine/models.cjs'),'resolveChat',async()=>config);
  const preview=await Pipeline.previewWorldbook(s,role.id,'');
  assert.equal(preview.counts.selected,2);
  const calls=[],modelApi={resolveChat:async()=>config,call:async(_,req)=>{
    calls.push(req.purpose);
    const body=JSON.stringify(await req.prepareMessages(config,req.messages));
    assert.match(body,/设定_蓝风筝/);assert.match(body,/设定_挂图/);assert.doesNotMatch(body,/设定_media|\/api\/media\//);
    return {model:config,message:{content:'收到。'}};
  }};
  await Pipeline.run({getState:()=>s,mutate:fn=>({state:s,value:fn(s)}),roleId:role.id,targetId:target.id,modelApi});
  assert.deepEqual(calls,['chat']);
});

test('C2 F-04/F-24 browser file preflight, HTTP receipts, role preview and SQLite reread after restart',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:90000
},async t=>{
  const {createApp}=require('../server.cjs'),{chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-c2-')),s=S.initial();
  S.apply(s,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  const role=s.roles[0],picture='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../public/icons/pipi-192.png')).toString('base64');
  S.message(s,role,'user','挂图','text',{meta:{image:picture,caption:'蓝风筝'}});
  S.message(s,role,'user','转发标题','forward',{meta:{entries:[{type:'forward',senderName:'甲',content:'转发标题',
    meta:{entries:[{type:'image',senderName:'乙',content:picture,meta:{caption:'白海鸥'}}]}}]}});
  let browser,app;
  t.after(async()=>{
    try{await browser?.close();}finally{
      app?.server.closeAllConnections();await app?.close();
      assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-c2-\w{6}$/);
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    }
  });
  const start=async port=>{
    app=createApp({host:'127.0.0.1',port,dataDir:dir,initialState:()=>structuredClone(s),mediaTimers:false,providerUrlAllowlist:[]});
    return (await app.listen()).port;
  };
  const port=await start(0),origin='http://127.0.0.1:'+port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const ctx=await browser.newContext({viewport:{width:360,height:800},serviceWorkers:'block',reducedMotion:'reduce'});
  const setup=await ctx.request.post(origin+'/api/setup',{headers:{origin},data:{password:crypto.randomUUID(),displayName:'隔离测试'}});
  assert.equal(setup.status(),200);
  const {csrfToken}=await setup.json(),errors=[],posts=[];
  const read=async context=>{
    const res=await context.request.get(origin+'/api/state');assert.equal(res.status(),200);return res.json();
  };
  const open=async context=>{
    const page=await context.newPage();
    page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{
      if(request.url()===origin+'/api/action')posts.push(request.postDataJSON().type);
      if(/^\/api\/(chat$|engine\/models\/test)/.test(new URL(request.url()).pathname))errors.push('unexpected model request');
    });
    await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
    await page.goto(origin);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(async()=>{await Pipi.ensureMetadata();Pipi.showView('worldbooks');});
    await page.locator('#view[data-route=worldbooks]').waitFor();
    return page;
  };
  const page=await open(ctx);
  const shot=async(target,name)=>{
    if(!process.env.PIPI_C2_SHOTS)return;
    if(name!=='rejected')await target.locator('#toast.visible').waitFor({state:'detached'});
    await target.screenshot({path:path.join(process.env.PIPI_C2_SHOTS,name+'.png'),animations:'disabled'});
  };
  const choose=async data=>{
    const file=page.waitForEvent('filechooser');
    await page.locator('#view [data-wb-action=import-json]').first().click();
    await (await file).setFiles({name:'测试.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  };
  for(const [data,reason] of [[native([{},null]),'没有可导入'],[card([{entry:'错误',keys:['/([/gi']}]),'正则'],
    [tavern([{entry:limitText+'末'}]),'超过 20000']]){
    await choose(data);await page.locator('#toast').filter({hasText:reason}).waitFor();
    assert.equal(await page.locator('#overlay .wb-form').count(),0);assert.deepEqual(posts,[]);
    const res=await ctx.request.post(origin+'/api/action',{headers:{origin,'X-CSRF-Token':csrfToken},
      data:{type:'worldbook.import',payload:{raw:JSON.stringify(data)}}});
    assert.equal(res.status(),400);assert.ok((await res.json()).error.includes(reason));
    assert.deepEqual((await read(ctx)).worldbooks,[]);
  }
  await shot(page,'rejected');
  const books=[];
  for(const data of [native([...many(),null,{entry:'第 201 条'}]),native([{entry:limitText}]),
    tavern(['挂图','蓝风筝','白海鸥','media'].map(key=>({comment:'词条'+key,key:[key],entry:'设定'+key}))) ]){
    const expected=Patterns.preflightImport(data),count=expected.entries.length;
    await choose(data);
    const note=await page.locator('#overlay .wb-form-tip').innerText();
    assert.ok(note.includes('将导入 '+count+' 条词条'),note);
    if(count===200){
      assert.match(note,/正文为空 1 条.*格式无效 1 条.*超出 200 条上限 1 条/);
      await shot(page,'preview');
    }
    assert.equal(posts.length,books.length,'no preflight upload');
    if(books.length===2)await page.locator('#overlay [data-wb-import-scope] [data-scope=global]').click();
    const saved=page.waitForResponse(r=>r.url()===origin+'/api/action'&&r.request().postDataJSON().type==='worldbook.import');
    await page.locator('#overlay .modal-submit').click();
    const response=await saved;assert.equal(response.status(),200);
    const receipt=await response.json();assert.ok(receipt.createdId);
    assert.equal(receipt.importedCount,count);assert.deepEqual(receipt.skipped,expected.skipped);assert.equal(receipt.truncatedCount,0);
    assert.equal(receipt.skippedCount,count===200?3:0);
    await page.locator('#view[data-route=worldbook-detail]').waitFor();
    await page.locator('#toast').filter({hasText:'已导入 '+count+' 条词条'}).waitFor();
    const book=(await read(ctx)).worldbooks.find(item=>item.id===receipt.createdId);
    assert.equal(book.scope,books.length===2?'global':'roles');
    assert.deepEqual(book.entries.map(row=>row.content),expected.entries.map(row=>row.content));
    assert.equal(await page.locator('#view .wb-entry-card').count(),book.entries.length);
    books.push(book);
    await page.locator('#view .back-btn').first().click();await page.locator('#view[data-route=worldbooks]').waitFor();
  }
  assert.deepEqual(posts,Array(3).fill('worldbook.import'));
  const tester=async target=>{
    await target.locator('#view [data-wb-action=tester]').first().click();
    await target.locator('.wb-tester .pipi-picker-trigger').click();
    const response=target.waitForResponse(r=>r.url()===origin+'/api/engine/worldbook/preview'&&r.request().postDataJSON().roleId===role.id);
    await target.locator('[data-picker-option="1"]').click();
    const result=await (await response).json();
    assert.equal(result.counts.selected,3);
    assert.ok(result.selected.every(x=>x.bookId===books[2].id));
    const selected=result.selected.map(x=>x.id).sort();
    assert.deepEqual(selected,books[2].entries.slice(0,3).map(x=>x.id).sort());
    await target.locator('[data-wb-test-out]').filter({hasText:'词条白海鸥'}).waitFor();
    assert.equal(await target.locator('#overlay .modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  };
  await tester(page);await shot(page,'trigger');
  const before=await read(ctx),cookies=await ctx.cookies(origin);
  await ctx.close();app.server.closeAllConnections();await app.close();app=null;
  await start(port);
  const reopened=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  await reopened.addCookies(cookies);
  const after=await read(reopened);
  assert.deepEqual(after.worldbooks,books);assert.deepEqual(after.messages,before.messages);
  const fresh=await open(reopened);await tester(fresh);await shot(fresh,'restart');
  assert.deepEqual(errors,[]);assert.equal(posts.length,3);
});
