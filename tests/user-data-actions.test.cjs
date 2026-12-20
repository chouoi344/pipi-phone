// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {createApp}=require('../server.cjs'),{readState}=require('./fixtures/stored-state.cjs');
const World=require('../lib/engine/worldbook.cjs'),MS=require('../lib/engine/memory-store.cjs');
const schedule='engine/schedule',memory='engine/memory';
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-data-actions-'));
  let app,url,headers;
  async function start(){
    app=createApp({dataDir:dir,demoModel:true,assetBuildDir:path.join(dir,'assets')});
    const {port}=await app.listen(0,'127.0.0.1');
    url='http://127.0.0.1:'+port;
    headers={origin:url,'content-type':'application/json'};
  }
  t.after(async()=>{
    await app.close();
    if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('pipi-data-actions-'))fs.rmSync(dir,{recursive:true,force:true});
  });
  async function post(route,body,status=200){
    const response=await fetch(url+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,status,route+' '+(body.action||body.type||'')+' '+(data.error||''));
    if(data.csrfToken)Object.assign(headers,{cookie:response.headers.get('set-cookie').split(';')[0],'x-csrf-token':data.csrfToken});
    return data;
  }
  const act=(type,payload,status)=>post('action',{type,payload},status),state=()=>readState(app.db);
  const password='synthetic-user-data-2026';
  await start();await post('setup',{displayName:'隔离测试',password});
  const roleId=(await act('role.save',{name:'甲'})).createdId,other=(await act('role.save',{name:'乙'})).createdId;
  const restart=async()=>{await app.close();await start();await post('login',{password});};
  return {dir,roleId,other,post,act,state,restart,get db(){return app.db;}};
}
const context=(s,id)=>World.resolveForRole(s,id,{maxContextTokens:64000}).afterChar;
async function bookEditor(f,id){
  const snapshot=f.state(),book=snapshot.worldbooks.find(row=>row.id===id);
  const edit={dataset:{wbAction:'edit-scope',id}},view={querySelectorAll:()=>[edit],querySelector:()=>null};
  let submit,sent;
  const window={Pipi:{esc:String,avatar:()=>'',getState:()=>snapshot,toast:()=>{},
    openModal:(_title,_html,save)=>{submit=save;},act:(type,payload)=>{sent=payload;return f.act(type,payload);}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/worldbooks.js'),'utf8'),
    {window,crypto:globalThis.crypto,document:{querySelector:key=>key==='#view'?view:null}});
  window.PipiWorldbooks.bind('worldbook-detail',id);await edit.onclick();
  return async patch=>{
    const fields={...book,...patch};
    await submit({querySelector:selector=>({value:fields[selector.slice(6,-1)]}),
      querySelectorAll:()=>fields.manualRoleIds.map(value=>({value}))});
    return structuredClone(sent);
  };
}
test('A stale description editor cannot restore a removed reader or overwrite a newer title',async t=>{
  const f=await fixture(t),{roleId,other,act,state}=f;
  const {createdId:id}=await act('worldbook.save',{name:'原名',scope:'roles',manualRoleIds:[other,roleId]});
  await act('worldbook.entry.save',{bookId:id,title:'背景',constant:true,content:'只给甲的设定'});
  const first=await bookEditor(f,id),second=await bookEditor(f,id);
  assert.match(context(state(),other),/只给甲/);
  await first({name:'新名',manualRoleIds:[roleId]});
  assert.doesNotMatch(context(state(),other),/只给甲/);
  const sent=await second({description:'仅改简介',manualRoleIds:[roleId,other]});
  assert.doesNotMatch(context(state(),other),/只给甲/);
  assert.equal(state().worldbooks[0].name,'新名');assert.equal(state().worldbooks[0].description,'仅改简介');
  assert.deepEqual(Object.keys(sent).sort(),['description','expectedFields','id']);
  const stale={id,scope:'roles',manualRoleIds:[other]};
  await act('worldbook.save',{...stale,expectedFields:{scope:'roles',manualRoleIds:[other,roleId]}},409);
  await act('worldbook.save',{...stale,name:'原名',description:'旧版整表'},409);
  assert.match(context(state(),roleId),/只给甲/);assert.doesNotMatch(context(state(),other),/只给甲/);
});
const day=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
const promise={type:'tell',date:day,time:'15:00',content:'带伞'};
for(const [action,key,fields,cancel]of [
  ['savePromise','promises',{promise},'cancelPromise'],
  ['saveUserEvent','userEvents',{event:{date:day,time:'15:00',content:'买花'}},'removeUserEvent'],
  ['saveEvent','events',{event:{startDate:day,endDate:day,content:'旅行'}},'cancelEvent']
])test('B concurrent '+action+', restart and delayed replay preserve just one record',async t=>{
  const {roleId,post,state,restart}=await fixture(t);
  const create=()=>post(schedule,{roleId,action,...fields,requestId:'stable-schedule'});
  const [a,b]=await Promise.all([create(),create()]);await restart();const c=await create();
  const rows=()=>state().engine.data.schedule[key][roleId];
  assert.equal(rows().length,1);const id=rows()[0].id;
  for(const response of [a,b,c])assert.equal(response.result.id,id);
  if(key==='promises')assert.deepEqual(state().engine.jobs.map(j=>j.promiseIds),[[id]]);
  await post(schedule,{roleId,action:cancel,id});
  assert.equal((await create()).result.id,id);
  assert.ok(rows().every(item=>item.status==='cancelled'));
  assert.ok(!state().engine.jobs.some(j=>j.status==='pending'));
});
test('B cancelling the only manual tell prevents actual delivery, keeping a separate explicit reminder intact',async t=>{
  const {roleId,post,state}=await fixture(t);
  const {result:p}=await post(schedule,{roleId,action:'savePromise',promise,requestId:'single-tell'});
  await post(schedule,{roleId,action:'cancelPromise',id:p.id});
  const s=state(),count=s.messages.length;
  require('../lib/engine/modules/scheduler.cjs').jobs[0].run({getState:()=>s,mutate:fn=>({value:fn(s)}),
    now:p.dueAt,onlineSince:Date.now(),initiate:assert.fail,isBusy:()=>false});
  assert.equal(s.messages.length,count);
  const {job}=await post('engine/jobs/save',{roleId,requestId:'before-tell',note:'吃饭',schedule:{type:'once',at:p.dueAt}});
  const {result:q}=await post(schedule,{roleId,action:'savePromise',promise:{...promise,content:'吃饭'},requestId:'with-timer'});
  assert.deepEqual(state().engine.jobs.filter(j=>j.status==='pending').map(j=>j.id),[job.id]);
  await post(schedule,{roleId,action:'cancelPromise',id:q.id});
  assert.equal(state().engine.jobs.find(j=>j.id===job.id).status,'pending');
});
test('C manual memory has one receipt per friend across both routes in either order',async t=>{
  const {dir,roleId,other,act,post,state,restart}=await fixture(t);
  const reindex=t.mock.method(require('../lib/engine/modules/memory.cjs'),'reindexEdit',async()=>{});
  for(const engineFirst of [true,false]){
    const draft={roleId,content:'手写记忆',requestId:'memory-'+engineFirst};
    const old=()=>act('memory.save',draft),add=()=>post(memory,{...draft,action:'add',locked:true,importance:0.85});
    const first=await (engineFirst?add():old());await restart();const next=await (engineFirst?old():add());
    const cards=MS.listCards(dir,state(),roleId,{limit:null});
    assert.equal(cards.length,1);assert.equal(state().memories.filter(m=>m.roleId===roleId).length,1);
    assert.equal((engineFirst?first:next).card.id,cards[0].id);assert.equal((engineFirst?next:first).createdId,cards[0].id);
    await post(memory,{roleId,action:'delete',id:cards[0].id});await old();
    assert.equal(MS.listCards(dir,state(),roleId,{limit:null}).length,0);
    await act('memory.save',{...draft,roleId:other});
  }
  assert.equal(MS.listCards(dir,state(),other,{limit:null}).length,2);
  assert.equal(reindex.mock.callCount(),4);
});
test('D repeated unlock is stable and an old request cannot undo a later edit',async t=>{
  const {roleId,post}=await fixture(t),{card}=await post(memory,{roleId,action:'add',content:'手写',locked:true});
  const unlock={roleId,action:'toggleLock',id:card.id,locked:false,expectedUpdatedAt:card.updatedAt};
  const first=await post(memory,unlock),second=await post(memory,unlock);
  assert.equal(first.card.locked,false);assert.equal(second.card.locked,false);assert.equal(second.card.updatedAt,first.card.updatedAt);
  const again=await post(memory,{...unlock,locked:true,expectedUpdatedAt:first.card.updatedAt});
  assert.equal(again.card.locked,true);
  assert.match((await post(memory,unlock,409)).error,/刷新/);
  await post(memory,{roleId,action:'toggleLock',id:card.id},409);
});
test('E lost friend response returns the original ID but a fresh form may reuse the name',async t=>{
  const {act,state,restart}=await fixture(t),input={name:'同名',requestId:'friend-form'};
  await act('role.save',input);const original=state().roles.at(-1).id;
  await restart();const retry=await act('role.save',input);
  assert.equal(retry.createdId,original);assert.equal(state().roles.length,3);
  assert.equal(state().messages.filter(m=>m.roleId===original).length,1);
  await act('role.save',{...input,name:'不同内容'},409);
  const another=await act('role.save',{...input,requestId:'friend-again'});
  assert.notEqual(another.createdId,original);assert.equal(state().roles.length,4);
});
for(const type of ['worldbook.save','worldbook.import','worldbook.entry.save'])test('F replay '+type+' preserves ID and import statistics',async t=>{
  const {roleId,act,state,restart}=await fixture(t);
  const entry={constant:true,title:'背景',content:'唯一设定'};
  const payload=type==='worldbook.entry.save'?{bookId:(await act('worldbook.save',{name:'书'})).createdId,...entry}:
    type==='worldbook.import'?{name:'书',scope:'global',raw:{entries:[entry,{content:''}]}}:{name:'书',scope:'global',entries:[entry]};
  const create=()=>act(type,{...payload,requestId:'book-form'});
  const [first,second]=await Promise.all([create(),create()]);await restart();const third=await create();
  assert.equal(state().worldbooks.length,1);const [book]=state().worldbooks;assert.equal(book.entries.length,1);
  assert.equal(context(state(),roleId).split('唯一设定').length,2);
  for(const result of [first,second,third]){
    assert.equal(result.createdId,type==='worldbook.entry.save'?book.entries[0].id:book.id);
    if(type==='worldbook.import'){
      assert.equal(result.importedCount,1);assert.equal(result.skippedCount,1);
      assert.deepEqual(result.skipped,first.skipped);assert.equal(result.truncatedCount,0);
    }
  }
  await act('worldbook.delete',{id:book.id});
  assert.equal((await create()).createdId,first.createdId);assert.equal(state().worldbooks.length,0);
});
test('G replaying a deleted ledger draft cannot recreate it',async t=>{
  const {act,state,restart}=await fixture(t);
  const input={date:day,type:'expense',category:'日常',amountCents:123,requestId:'ledger-draft'};
  await act('ledger.save',input);await act('ledger.delete',{id:state().ledger[0].id});await restart();
  await act('ledger.save',input);assert.equal(state().ledger.length,0);
  await act('ledger.save',{...input,requestId:'ledger-fresh'});assert.equal(state().ledger.length,1);
});
for(const action of ['toggleLock','delete','removeWardrobe','removeUserEvent'])test('H '+action+' distinguishes missing, wrong friend and completed deletion',async t=>{
  const {roleId,other,post,act,restart}=await fixture(t);
  const route=action.startsWith('remove')?schedule:memory;
  const record=route===memory?(await post(memory,{roleId,action:'add',content:'朋友的记录'})).card:
    (await post(schedule,action==='removeWardrobe'?{roleId,action:'addWardrobe',item:{description:'外套'}}:
      {roleId,action:'saveUserEvent',event:{content:'事项'}})).result;
  const key=action==='removeWardrobe'?'itemId':'id';
  const input={action,roleId,[key]:record.id,...(action==='toggleLock'?{locked:true,expectedUpdatedAt:record.updatedAt}:{})};
  assert.match((await post(route,{...input,[key]:'missing'},404)).error,/不存在/);
  assert.match((await post(route,{...input,roleId:other},409)).error,/好友/);
  if(action==='delete')await act('memory.delete',{roleId:other,id:record.id},409);
  const result=await post(route,input);
  if(action==='toggleLock')assert.equal(result.card.locked,true);
  else{
    assert.equal(result.deleted,true);await restart();
    const retry=await post(route,input);
    assert.equal(retry.deleted,true);assert.equal(retry.alreadyDeleted,true);
  }
});
test('I identical clothing with a different season saves the submitted winter selection',async t=>{
  const {post,roleId}=await fixture(t);
  const add=seasons=>post(schedule,{roleId,action:'addWardrobe',item:{description:' 大衣 ',category:'外出',seasons}});
  await add(['秋']);const winter=await add(['冬']);
  assert.deepEqual(winter.result.seasons,['冬']);
  assert.deepEqual(winter.view.wardrobe.find(x=>x.id===winter.result.id).seasons,['冬']);
  assert.equal((await add(['冬'])).result.id,winter.result.id);
});
test('J blocked friends cannot create a tell or turn a non-reminder promise into one',async t=>{
  const {roleId,act,state,post}=await fixture(t);
  const {result}=await post(schedule,{roleId,action:'savePromise',promise:{...promise,type:'do'}});
  await act('role.save',{id:roleId,permissions:{blocked:true}});
  for(const id of [undefined,result.id]){
    const denied=await post(schedule,{roleId,action:'savePromise',promise:{...promise,id}},403);
    assert.match(denied.error,/黑名单/);
  }
  assert.equal(state().engine.jobs.length,0);assert.equal(state().engine.data.schedule.promises[roleId].length,1);
});
test('A reader scope and manual selection must match the same original version',async t=>{
  const {roleId,other,act,state}=await fixture(t);
  const {createdId:id}=await act('worldbook.save',{name:'原本公开',scope:'global'});
  const expectedFields={scope:'global',manualRoleIds:[]};
  const narrow={id,scope:'roles',manualRoleIds:[],expectedFields};
  await act('worldbook.save',narrow);await act('worldbook.save',narrow);
  await act('worldbook.save',{...narrow,manualRoleIds:[other]},409);
  await act('worldbook.bind',{...narrow,manualRoleIds:[other]},409);
  await act('worldbook.bindRole',{roleId,addBookIds:[id]});
  await act('worldbook.bindRole',{roleId:other,bookIds:[id]},409);
  assert.deepEqual(state().worldbooks[0].manualRoleIds,[roleId]);
});
test('B separate requests for the same tell may share a timer until the last cancellation',async t=>{
  const {roleId,post,state}=await fixture(t);
  const create=async requestId=>(await post(schedule,{roleId,action:'savePromise',requestId,promise})).result.id;
  const one=await create('promise-one'),two=await create('promise-two');
  assert.notEqual(one,two);
  await post(schedule,{roleId,action:'cancelPromise',id:one});
  assert.deepEqual(state().engine.jobs.filter(j=>j.status==='pending').map(j=>j.promiseIds),[[two]]);
  await post(schedule,{roleId,action:'cancelPromise',id:two});
  assert.equal(state().engine.jobs.filter(j=>j.status==='pending').length,0);
  const third=await create('promise-three');
  const p=state().engine.data.schedule.promises[roleId].find(item=>item.id===third);
  const input={roleId,requestId:'after-tell',note:p.content,schedule:{type:'once',at:p.dueAt}};
  const {job}=await post('engine/jobs/save',input);
  assert.deepEqual(state().engine.jobs.filter(j=>j.status==='pending').map(j=>j.id),[job.id]);
  assert.equal((await post('engine/jobs/save',input)).job.id,job.id);
  await post(schedule,{roleId,action:'cancelPromise',id:third});
  assert.equal(state().engine.jobs.find(j=>j.id===job.id).status,'pending');
  const second=await post('engine/jobs/save',{...input,requestId:'another-reminder'});
  assert.notEqual(second.job.id,job.id);
});
test('existing draft receipt rows survive schema upgrade and new receipts survive restart',async t=>{
  const f=await fixture(t);
  await f.act('moment.create',{content:'旧回执',requestId:'previous-moment'});
  f.db.exec('ALTER TABLE draft_receipts DROP COLUMN result');
  await f.restart();
  const legacy=f.db.prepare('SELECT signature,result FROM draft_receipts WHERE id=?').get('previous-moment');
  assert.ok(legacy.signature);assert.equal(legacy.result,null);
  await f.act('moment.create',{content:'旧回执',requestId:'previous-moment'});
  assert.equal(f.state().moments.length,1);
  const draft={name:'升级后的朋友',requestId:'upgraded-form'};
  const {createdId}=await f.act('role.save',draft);await f.restart();
  assert.equal((await f.act('role.save',draft)).createdId,createdId);
});
test('main write failure leaves no draft, deletion, memory or timer receipt behind',async t=>{
  const f=await fixture(t),{post,act,roleId,state}=f;
  const add=status=>post(memory,{roleId,action:'add',content:'回滚测试',requestId:'memory-failure'},status);
  const tell=status=>post(schedule,{roleId,action:'savePromise',requestId:'promise-failure',promise},status);
  const ledger={date:day,type:'income',category:'日常',amountCents:456,requestId:'ledger-before'};
  await act('ledger.save',ledger);
  const remove=status=>act('ledger.delete',{id:state().ledger[0].id},status);
  f.db.exec("CREATE TEMP TRIGGER fail_write BEFORE UPDATE ON app BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  await add(500);await tell(500);await remove(500);
  assert.equal(f.db.prepare('SELECT count(*) n FROM draft_receipts').get().n,0);
  assert.equal(state().engine.jobs.length,0);assert.equal(MS.listCards(f.dir,state(),roleId,{limit:null}).length,0);
  assert.equal(state().ledger.length,1);f.db.exec('DROP TRIGGER fail_write');
  await add();await tell();await remove();
  assert.equal(f.db.prepare('SELECT count(*) n FROM draft_receipts').get().n,3);
  assert.equal(state().engine.jobs.length,1);assert.equal(MS.listCards(f.dir,state(),roleId,{limit:null}).length,1);
  assert.equal(state().ledger.length,0);
});
