// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test,before}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs'),GC=require('../lib/media-retention.cjs');
const {day}=GC,{randomUUID}=require('node:crypto');
const {createApp}=require('../server.cjs'),{readState}=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const pictures=[];
before(async()=>{
  const sharp=require('sharp');
  for(const n of [1,2,3,4]){
    const background={r:18+n*17,g:70+n*27,b:98+n*35};
    pictures.push(await sharp({create:{width:12,height:12,channels:3,background}}).png().toBuffer());
  }
});
const photoBytes=()=>pictures.slice(0,3).reduce((size,png)=>size+png.length,0);
const file=(dir,ref)=>path.join(dir,'media',path.basename(ref));
const exists=(dir,ref)=>fs.existsSync(file(dir,ref));
const restore=s=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},S.initial());
const row=(s,id)=>s.messages.find(m=>m.id===id);
const plan=(s,now,extra={})=>GC.candidates(s,{now,days:7,startedAt:0,...extra});

function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-d3-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir),/^pipi-d3-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return dir;
}
function fixture(t){
  const dir=temp(t),s=S.initial();
  for(const name of ['引用甲','引用乙'])S.apply(s,'role.save',{name,momentsAutoEnabled:false,outreachEnabled:false});
  const [a,b]=s.roles;
  const [image,modelImage,thumb,other]=pictures.map(png=>Media.saveImage(dir,png));
  const original=S.message(s,a,'user',image,'image',{meta:{modelImage,thumb,caption:'照片说明'}});
  const reply=S.message(s,a,'user','带引用的原聊天','text',{meta:{quote:S.quote(s,a.id,original.id)}});
  s.profile.avatar=other;
  return {dir,s,a,b,original,reply,image,modelImage,thumb,other};
}

for(const [action,reason] of [['message.recall','recalled'],['message.delete','deleted']]){
  test('F-19 '+action+' 同步隐藏，撤回立即抹去引用，单删保留快照至到期',t=>{
    const {dir,s,original,reply,image,modelImage,thumb,other}=fixture(t);
    S.apply(s,action,{id:original.id});
    const shown=row(S.publicState(s),reply.id).meta.quote;
    assert.deepEqual(shown,{sender:'user',type:'text',content:'',unavailable:reason});
    const old=restore(s),stored=row(old,reply.id),q=stored.meta.quote;
    if(action==='message.recall'){
      assert.deepEqual(q,shown);
      assert.deepEqual(plan(old,reply.createdAt+7*day),[]);
      assert.deepEqual(GC.cleanOrphans(dir,GC.mediaReferences(old),reply.createdAt+7*day),{count:3,bytes:photoBytes()});
      assert.equal(exists(dir,other),true);
      return;
    }
    assert.equal(q.image,image);assert.equal(q.modelImage,modelImage);assert.equal(q.thumb,thumb);
    const now=reply.createdAt+7*day;
    assert.deepEqual(plan(old,now-1),[]);
    assert.deepEqual(plan(old,now,{startedAt:reply.createdAt+1}),[]);
    assert.deepEqual(plan(old,now+90*day,{days:'forever'}),[]);
    assert.deepEqual(plan(old,now-1,{pressure:true}),[]);
    stored.status='pending';assert.deepEqual(plan(old,now),[]);stored.status='sent';
    const before=structuredClone(old.messages),items=plan(old,now);
    assert.deepEqual(GC.affected(items,ref=>fs.statSync(file(dir,ref)).size),{images:1,voices:0,bytes:photoBytes()});
    assert.deepEqual(old.messages,before);
    assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(old),now).count,0);
    GC.expire(old,items,now);
    assert.equal(stored.content,reply.content);assert.equal(stored.meta.expired,undefined);
    assert.deepEqual(q.expired,{kind:'image',at:now});assert.equal(q.caption,'照片说明');
    for(const key of ['image','thumb','modelImage'])assert.equal(q[key],undefined);
    assert.deepEqual(row(S.publicState(old),reply.id).meta.quote,shown);
    assert.deepEqual(old.messages.map(m=>m.id),before.map(m=>m.id));
    assert.deepEqual(plan(old,now+day),[]);
    const after=restore(old);
    assert.deepEqual(row(after,reply.id),stored);
    assert.deepEqual(GC.cleanOrphans(dir,GC.mediaReferences(after),now),{count:3,bytes:photoBytes()});
    for(const ref of [image,modelImage,thumb])assert.equal(exists(dir,ref),false);
    assert.equal(exists(dir,other),true);
    for(const field of ['image','modelImage','audio','content']){
      const invalid=structuredClone(after);
      row(invalid,reply.id).meta.quote[field]=image;
      assert.throws(()=>restore(invalid),/已过期媒体不能保留原文件/);
    }
  });
}

test('F-19 有效无 ID 转发、收藏、跨好友共用、记忆及缩略图仍计入引用，最后一处解除后才回收',t=>{
  const {dir,s,b,original,reply,image,modelImage,thumb}=fixture(t);
  S.apply(s,'message.forward',{ids:[reply.id],targetRoleId:b.id,mode:'merged'});
  const forwarded=s.messages.at(-1),live=forwarded.meta.entries[0].meta.quote;
  assert.equal(live.messageId,undefined);assert.equal(live.image,image);
  S.apply(s,'message.favorite',{id:original.id});
  S.apply(s,'message.delete',{id:original.id});
  const now=reply.createdAt+8*day;
  const shared=S.message(s,b,'user',image,'image',{createdAt:now,meta:{thumb}});
  const extra={memoryCard:{picture:modelImage}};
  const refs=()=>GC.mediaReferences(s,extra),count=ref=>refs().get(path.basename(ref))||0;
  assert.equal(count(image),4);
  GC.expire(s,plan(s,now),now);
  assert.equal(count(image),3);assert.equal(count(modelImage),3);assert.equal(count(thumb),3);
  assert.equal(row(restore(s),forwarded.id).meta.entries[0].meta.quote.image,image);
  assert.equal(GC.cleanOrphans(dir,refs(),now).count,0);
  S.apply(s,'message.deleteMany',{roleId:b.id,ids:[shared.id,forwarded.id]});
  assert.equal(count(image),1);assert.equal(GC.cleanOrphans(dir,refs(),now).count,0);
  S.apply(s,'favorite.delete',{id:s.favorites[0].id});
  assert.equal(GC.cleanOrphans(dir,refs(),now).count,2);
  assert.equal(exists(dir,modelImage),true);
  delete extra.memoryCard.picture;
  assert.equal(GC.cleanOrphans(dir,refs(),now).count,1);
  assert.equal(exists(dir,modelImage),false);
});

test('F-19 失效前收藏的引用独立保留，失效后再收藏不复制隐藏原图，也不改写原聊天',t=>{
  const {dir,s,a,original,reply,image,other}=fixture(t);
  const before=S.message(s,a,'user','提前收藏','text',{meta:{quote:S.quote(s,a.id,original.id)}});
  S.apply(s,'message.favorite',{id:before.id});
  S.apply(s,'message.delete',{id:original.id});
  const hidden=structuredClone(reply.meta.quote);
  reply.meta.image=other;
  S.apply(s,'message.favorite',{id:reply.id});
  const [old,recent]=s.favorites;
  assert.equal(old.meta.quote.image,image);
  assert.deepEqual(recent.meta.quote,row(S.publicState(s),reply.id).meta.quote);
  assert.equal(recent.meta.image,other);assert.equal(recent.content,reply.content);
  assert.deepEqual(reply.meta.quote,hidden);
  const now=before.createdAt+90*day;
  const restored=restore(s);
  GC.expire(restored,plan(restored,now),now);
  assert.deepEqual(restored.favorites,s.favorites);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(restored),now).count,0);
  S.apply(restored,'favorite.delete',{id:old.id});
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(restored),now).count,3);
  assert.equal(exists(dir,other),true);
});

test('F-19 同一气泡的配图、隐藏引用和重复引用分别到期，同文件按剩余引用决定是否释放',t=>{
  const {dir,s,a,original,reply,image,modelImage,thumb,other}=fixture(t);
  const later=S.message(s,a,'user','后引用的文字','text',{createdAt:reply.createdAt+day,meta:{quote:S.quote(s,a.id,original.id)}});
  Object.assign(reply.meta,{image:other,thumb,caption:'自己的配文'});
  S.apply(s,'message.delete',{id:original.id});
  const first=reply.createdAt+7*day,items=plan(s,first);
  assert.equal(new Set(items.map(item=>item.id)).size,2);
  assert.deepEqual(GC.affected(items,()=>1),{images:2,voices:0,bytes:4});
  GC.expire(s,items,first);
  assert.equal(reply.meta.expired.kind,'image');assert.equal(reply.meta.quote.expired.kind,'image');
  assert.equal(reply.meta.caption,'自己的配文');assert.equal(reply.meta.quote.caption,'照片说明');
  assert.equal(reply.meta.thumb,thumb);assert.equal(later.meta.quote.image,image);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(s),first).count,0);
  const saved=restore(s),last=first+day;
  GC.expire(saved,plan(saved,last),last);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(saved),last).count,2);
  assert.deepEqual([image,modelImage,thumb,other].map(ref=>exists(dir,ref)),[false,false,true,true]);
  assert.equal(row(restore(saved),reply.id).meta.thumb,thumb);
});

test('F-19 预览不构成删除许可，执行前再次确认引用仍不可用，保留最近上传的同名文件',t=>{
  const {dir,s,original,reply,image,modelImage,thumb}=fixture(t);
  S.apply(s,'message.delete',{id:original.id});
  const now=reply.createdAt+90*day,items=plan(s,now);
  assert.equal(items.length,1);
  delete reply.meta.quote.unavailable;
  GC.expire(s,items,now);
  assert.equal(reply.meta.quote.image,image);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(s),now).count,0);
  reply.meta.quote.unavailable='deleted';
  fs.utimesSync(file(dir,image),new Date(now),new Date(now));
  GC.expire(s,plan(s,now),now);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(s),now).count,2);
  assert.deepEqual([image,modelImage,thumb].map(ref=>exists(dir,ref)),[true,false,false]);
  assert.equal(GC.cleanOrphans(dir,GC.mediaReferences(s),now+day+1).count,1);
});

test('F-19 嵌套旧图文引用与气泡自身分别处理，过期的旧图文朗读和活引用不被连带清理',t=>{
  const {s,a,original,reply,image,other}=fixture(t);
  S.apply(s,'message.delete',{id:original.id});
  const q=reply.meta.quote,now=reply.createdAt+8*day;
  Object.assign(q,{type:'text',content:'保留被引用的文字'});
  Object.assign(reply.meta,{expired:{kind:'image',at:reply.createdAt},audio:'/api/media/'+'d'.repeat(64)+'.wav'});
  const nested={senderName:'甲',type:'text',content:'合并转发中的原文',meta:{quote:{
    sender:'user',type:'image',content:image,unavailable:'deleted'
  }}};
  const group=S.message(s,a,'user','合并记录','forward',{createdAt:reply.createdAt,meta:{entries:[
    {senderName:'乙',type:'forward',content:'嵌套',meta:{entries:[nested]}}
  ]}});
  const keep=S.message(s,a,'user',other,'image',{createdAt:now});
  const valid=S.message(s,a,'user','有效引用','text',{createdAt:now,meta:{quote:S.quote(s,a.id,keep.id)}});
  const old=restore(s),items=plan(old,now);
  assert.equal(items.length,2);
  assert.equal(GC.affected(items,()=>1).bytes,3);
  S.apply(old,'message.favorite',{id:group.id});
  const favorite=old.favorites[0].meta.entries[0].meta.entries[0];
  assert.deepEqual(favorite.meta.quote,{sender:'user',type:'text',content:'',unavailable:'deleted'});
  GC.expire(old,items,now);
  const read=restore(old),stored=row(read,reply.id);
  assert.equal(stored.meta.quote.content,q.content);assert.equal(stored.meta.quote.image,undefined);
  assert.equal(stored.meta.audio,reply.meta.audio);assert.deepEqual(stored.meta.expired,reply.meta.expired);
  assert.deepEqual(row(read,valid.id),{...valid,meta:{...valid.meta,quote:{...valid.meta.quote,quoteSource:S.copyTag(keep.id)}}});
  const entry=row(read,group.id).meta.entries[0].meta.entries[0];
  assert.equal(entry.content,nested.content);
  assert.equal(entry.meta.quote.content,'');assert.equal(entry.meta.quote.thumb,undefined);
  assert.equal(entry.meta.quote.unavailable,'deleted');
});

async function start(dir,now,initial){
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],
    mediaMigrationClock:()=>now-10*day,mediaClock:()=>now,...(initial?{initialState:()=>initial}:{})});
  const {port}=await app.listen();
  return {base:'http://127.0.0.1:'+port,read:()=>readState(app.db),close:()=>app.close()};
}

async function api(phone){
  const headers={Origin:phone.base};
  async function request(route,body){
    const response=await fetch(phone.base+route,{headers:{...headers,'Content-Type':Buffer.isBuffer(body)?'application/x-tar':'application/json'},
      ...(body===undefined?{}:{method:'POST',body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});
    const value=route.startsWith('/api/backup/download')&&response.ok?Buffer.from(await response.arrayBuffer()):await response.json();
    if(response.headers.has('set-cookie'))headers.Cookie=response.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)headers['X-CSRF-Token']=value.csrfToken;
    return {status:response.status,value};
  }
  async function post(route,body){
    const run=()=>request(route,body);
    const r=route.startsWith('/api/restore')?await restoreWhenIdle(run):await run();
    assert.equal(r.status,200,route+' '+(r.value.error||r.status));
    return r.value;
  }
  await post('/api/setup',{password:randomUUID()});
  return {post,async backup(format){
    if(format==='JSON')return post('/api/backup',{includeModelKeys:false});
    const {token}=await post('/api/backup/prepare',{includeKeys:false,includeMedia:true});
    return post('/api/backup/download?token='+token);
  },load:backup=>Buffer.isBuffer(backup)?post('/api/restore/tar',backup):post('/api/restore',{backup,confirm:true})};
}

for(const format of ['JSON','TAR']){
  test('F-19 '+format+' 旧快照跨实例恢复，到期后重新导出再恢复不带回已失效文件',async t=>{
    const {dir,s,reply,image,thumb,modelImage,original}=fixture(t);
    s.settings.mediaRetentionDays='forever';
    const to=temp(t),now=reply.createdAt+8*day;
    let phone=await start(dir,now,s);
    try{
      const source=await api(phone);
      await source.post('/api/action',{type:'message.delete',payload:{id:original.id}});
      const backup=await source.backup(format);
      await phone.close();phone=await start(to,now);
      const target=await api(phone);
      await target.load(backup);
      assert.equal(row(phone.read(),reply.id).meta.quote.image,image);
      for(const ref of [image,modelImage,thumb])assert.ok(exists(to,ref));
      const route='/api/storage/retention';
      const preview=await target.post(route,{retention:7,preview:true});
      assert.equal(preview.affected.images,1);
      assert.ok(exists(to,image));
      const result=await target.post(route,{retention:7,confirmationToken:preview.confirmationToken});
      assert.equal(result.storage.lastCleanup.files,3);
      assert.equal(result.storage.lastCleanup.releasedBytes,photoBytes());
      const visible=row(result.state,reply.id);
      assert.equal(visible.content,reply.content);assert.equal(visible.meta.quote.unavailable,'deleted');
      const cleaned=await target.backup(format);
      await target.load(cleaned);
      const saved=row(phone.read(),reply.id);
      assert.deepEqual(saved.meta.quote.expired,{kind:'image',at:now});
      assert.equal(saved.meta.quote.caption,'照片说明');
      assert.equal(saved.content,reply.content);
      for(const ref of [image,modelImage,thumb])assert.equal(exists(to,ref),false);
    }finally{await phone.close();}
  });
}

test('F-19 浏览器撤回、缩短保存期并确认，预览后新增的收藏跨重启保持可读',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const {dir,s,original,reply,image,thumb,modelImage}=fixture(t);
  // A separate live photo remains eligible for cleanup after the quote is erased.
  const independent=S.message(s,s.roles[0],'user',image,'image',{createdAt:reply.createdAt,meta:{modelImage,thumb}});
  s.settings.mediaRetentionDays='forever';
  const now=reply.createdAt+8*day,password=randomUUID(),errors=[];
  const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  let phone,ctx,page;
  async function open(first){
    phone=await start(dir,now,first?s:undefined);
    ctx=await browser.newContext({baseURL:phone.base,viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    const login=await ctx.request.post(first?'/api/setup':'/api/login',{headers:{Origin:phone.base},data:{password}});
    assert.equal(login.status(),200);
    page=await ctx.newPage();page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/');await page.locator('#view[data-route=chats]').waitFor();
  }
  try{
    await open(true);
    await page.evaluate(id=>Pipi.act('message.recall',{id}),original.id);
    await page.evaluate(id=>Pipi.act('message.favorite',{id}),reply.id);
    assert.deepEqual(phone.read().favorites[0].meta.quote,{sender:'user',type:'text',content:'',unavailable:'recalled'});
    await page.evaluate(()=>Pipi.showView('storage'));
    await page.locator('#view [data-storage-choose]').click();
    await page.locator('#overlay [name=storage-retention][value="7"]').check();
    await page.locator('#overlay .modal-submit').click();
    await page.locator('#view [data-storage-save]').click();
    const preview=page.locator('#overlay .storage-confirm-copy');
    assert.match(await preview.innerText(),/1 张图片、0 条语音/);
    assert.deepEqual(row(phone.read(),reply.id).meta.quote,{sender:'user',type:'text',content:'',unavailable:'recalled'});
    assert.equal(row(phone.read(),independent.id).content,image);
    await page.evaluate(image=>Pipi.act('image.favorite',{image}),image);
    const result=page.waitForResponse(r=>r.url().endsWith('/api/storage/retention'));
    await page.locator('#overlay .modal-submit').click();
    const {storage}=await (await result).json();
    assert.equal(storage.lastCleanup.files,1); // The live message retains its thumbnail.
    await ctx.close();await phone.close();phone=null;
    await open(false);
    const db=phone.read(),saved=row(db,reply.id);
    assert.equal(db.settings.mediaRetentionDays,7);
    assert.equal(row(db,original.id).meta.kind,'recalled');
    assert.equal(saved.content,reply.content);
    assert.equal(saved.meta.quote.image,undefined);assert.equal(saved.meta.quote.unavailable,'recalled');
    assert.equal(db.favorites.length,2);
    assert.equal(db.favorites.find(m=>m.messageId===reply.id).meta.quote.image,undefined);
    assert.equal(row(db,independent.id).meta.expired.kind,'image');
    assert.equal(row(db,independent.id).meta.thumb,thumb);
    assert.deepEqual([image,modelImage,thumb].map(ref=>exists(dir,ref)),[true,false,true]);
    await page.evaluate(()=>Pipi.showView('favorites'));
    await page.locator('#view .favorite-image-button').click();
    assert.equal(await page.locator('.image-stage > img').getAttribute('src'),image);
    assert.equal(await page.locator('.image-stage > img').evaluate(async img=>{await img.decode();return img.naturalWidth;}),12);
    assert.equal((await ctx.request.get(image)).status(),200);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await phone?.close();}
});
