// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const S=require('../lib/state.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs');
const Data=require('../lib/engine/schedule-data.cjs'),Life=require('../lib/engine/life-panel.cjs');
const Models=require('../lib/engine/models.cjs'),Wardrobe=require('../lib/engine/schedule-wardrobe.cjs');
const {createApp}=require('../server.cjs');
const at=Date.parse('2032-03-14T12:35:00Z');
function fixture(){
  const s=S.initial();s.settings.timezone='UTC';
  S.apply(s,'role.save',{name:'隔离测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  const id=s.roles[0].id;
  Schedule.saveSettings(s,id,{autoGenerate:false,weatherEnabled:false});
  return {s,id,roleId:id,mutate:write=>write(s),getState:()=>s};
}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const response=identity=>({message:{content:JSON.stringify(Object.fromEntries(Data.PROFILE_FIELDS.map(key=>[key,identity])))}});
function background(f,time){
  const turnNotes=[];
  Schedule.hooks.afterAssemble({...f,turnNotes,turnNow:time,kind:'chat'});
  return turnNotes.join('\n');
}
test('F-03 late profile generation keeps a same-millisecond edit and previous archives, including after restore',async t=>{
  const f=fixture(),{s,id}=f,gate=deferred();
  t.mock.method(Date,'now',()=>at);
  Schedule.saveProfile(s,id,{identity:'初始'});
  await Schedule.generateProfile(s,{...f,modelApi:{call:async()=>response('原有档案')}});
  const running=Schedule.generateProfile(structuredClone(s),{...f,modelApi:{call:()=>gate.promise}});
  Schedule.saveProfile(s,id,{identity:'手改'});
  gate.resolve(response('迟到的生成结果'));
  assert.equal((await running).identity,'手改');
  const check=state=>{
    const view=Schedule.view(state,id,at);
    assert.equal(view.profile.identity,'手改');assert.equal(view.profileMeta.source,'manual');
    assert.deepEqual(view.profileMeta.backups.map(x=>x.profile.identity),['初始']);
    assert.equal(state.engine.data.schedule.profileMeta[id].backups.length,1);
    assert.equal(view.generation.status,'ready');assert.equal(view.generation.error,undefined);
  };
  check(s);
  const restored=S.validateBackup({format:'pipi-phone',version:1,state:structuredClone(S.backupState(s))},S.initial(),{restore:true});
  check(restored);Schedule.restoreProfileBackup(restored,id,0);
  assert.equal(Schedule.view(restored,id,at).profile.identity,'初始');
});
test('F-03 only accepted history is shown and restored, even with legacy generated entries',()=>{
  const {s,id}=fixture();
  Schedule.saveProfile(s,id,{identity:'手改'});
  const backups=s.engine.data.schedule.profileMeta[id].backups=[
    {at,profile:{identity:'未采用'},candidate:true},{at,profile:{identity:'旧档案'}}
  ];
  const view=Life.view(s,id).schedule;
  assert.deepEqual(view.profileMeta.backups,[backups[1]]);
  const window={Pipi:{esc:String}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/schedule-ui.js'),'utf8'),{window});
  const html=window.PipiSchedule.renderProfile(view,new Set(['profile-manage']),key=>view.profile[key]||'');
  assert.match(html,/data-life-action="restoreProfileBackup" data-index="0">恢复 /);
  assert.doesNotMatch(html,/生成候选|未采用|data-index="1"/);
  assert.throws(()=>Schedule.restoreProfileBackup(s,id,1),{status:404});
  assert.equal(Schedule.restoreProfileBackup(s,id,0).identity,'旧档案');
  assert.equal(backups.length,2);
});
test('F-03 a restored version wins during generation, failures keep the profile, unrelated writes do not conflict',async()=>{
  const f=fixture(),{s,id}=f;
  Schedule.saveProfile(s,id,{identity:'第一版'});
  const generate=call=>Schedule.generateProfile(s,{...f,modelApi:{call}});
  await generate(async()=>{S.message(s,s.roles[0],'user','无关消息');return response('第二版');});
  const current=await generate(async()=>{Schedule.restoreProfileBackup(s,id,0);return response('第三版');});
  assert.equal(current.identity,'第一版');
  assert.equal(Schedule.view(s,id).profile.identity,'第一版');
  const history=structuredClone(Schedule.view(s,id).profileMeta);
  await assert.rejects(generate(async()=>{throw Error('本地模拟失败');}),/本地模拟失败/);
  assert.deepEqual(Schedule.view(s,id).profileMeta,history);
});
test('F-03 automatic first-day planning continues with a concurrent manual profile without retrying generation',async()=>{
  const f=fixture(),{s,id}=f,calls=[];
  await Schedule.generateForRole(structuredClone(s),{...f,now:()=>at,modelApi:{call:async(_,opts)=>{
    calls.push(opts.messages.at(-1).content);
    if(calls.length===1){Schedule.saveProfile(s,id,{identity:'手动建档'});return response('迟到的初始档案');}
    return {message:{content:JSON.stringify({slots:Array.from({length:12},(_,i)=>({
      start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'阅读'
    }))})}};
  }}});
  assert.equal(calls.length,2);assert.match(calls[1],/手动建档/);assert.doesNotMatch(calls[1],/迟到的初始档案/);
  assert.equal(Schedule.view(s,id,at).profile.identity,'手动建档');assert.equal(Schedule.view(s,id,at).generation.status,'ready');
});
test('F-28 the life timeline, model context and read-only tool use local clocks across midnight and DST without rewriting storage',async t=>{
  for(const [iso,zone,first,last]of [
    ['2026-11-17T12:00:00Z','Asia/Shanghai','20:00','22:00'],
    ['2026-11-17T15:00:00Z','Asia/Shanghai','23:00','01:00'],
    ['2026-03-08T06:00:00Z','America/New_York','01:00','04:00'],
    ['2026-11-01T05:00:00Z','America/New_York','01:00','02:00']
  ]){
    const f=fixture(),{s,id}=f,start=Date.parse(iso),time=start+15*60000;
    const clock=ms=>new Date(ms).toISOString().slice(11,16);
    const slots=['散步','看电影'].map((activity,i)=>({activity,start:clock(start+i*7200000),end:clock(start+(i+1)*7200000),
      startAt:start+i*7200000,endAt:start+(i+1)*7200000,outfitType:'outdoor',restType:'none',phone:'free'}));
    Schedule.saveSettings(s,id,{boundary:'00:00'});const plan=Schedule.saveForRole(s,id,{slots},time);
    const original=structuredClone(plan);s.settings.timezone=zone;
    const now=t.mock.method(Date,'now',()=>time);
    const viewData=Life.view(s,id).schedule,timeline=viewData.timeline;now.mock.restore();
    assert.equal(timeline[0].start,first);assert.equal(timeline[0].end,last);
    assert.equal(viewData.current.slots[0].start,first);assert.equal(viewData.current.slots[1].start,last);
    const prompt=background(f,time);assert.ok(prompt.includes(first+'—'+last+' 散步'),prompt);assert.ok(prompt.includes(last+' 看电影'),prompt);
    const view=await Schedule.tools[0].execute('query_life_schedule',{section:'plan'},{...f,now:time});
    assert.equal(view.plan.slots[0].start,first);assert.equal(view.plan.slots[0].end,last);
    assert.deepEqual(s.engine.data.schedule.days[id],original);
  }
});
test('F-28 legacy wall-clock schedules remain readable without timestamps',()=>{
  const f=fixture();
  Data.data(f.s).days[f.id]={day:'2032-03-14',slots:[{start:'12:00',end:'14:00',activity:'散步'}]};
  assert.match(background(f,at),/12:00—14:00 散步/);
});
test('F-29 simple outdoor edits refresh current and future clothes while preserving unrelated and past snapshots',()=>{
  for(const resend of [true,false]){
    const f=fixture(),{s,id}=f;
    const slots=['逛街','散步','休息','跑步','买菜','睡觉'].map((activity,i)=>({
      start:(i+11)+':00',end:(i+12)+':00',activity,outfitType:i===2?'home':i===5?'sleepwear':'outdoor',
      restType:i===5?'night_sleep':'none',startAt:Date.parse('2032-03-14T'+(i+11)+':00:00Z'),endAt:Date.parse('2032-03-14T'+(i+12)+':00:00Z')
    }));
    const clothes={outdoor:{description:'黄色外套',id:'外出旧衣',image:'旧图'},home:{description:'居家服',id:'家'},
      sports:{description:'运动套装',id:'运动'},sleepwear:{description:'睡衣',id:'睡眠'}};
    const old=Schedule.saveForRole(s,id,{outfit:'黄色外套',outfits:clothes,slots},at-3600000);
    const snapshots=structuredClone(old.slots.map(row=>row.outfitSnapshot));
    const update=outfit=>Schedule.saveForRole(s,id,{outfit,...(resend?{slots}:{} )},at);
    for(const desc of ['蓝色上衣','绿色上衣']){
      const plan=update(desc);
      assert.equal(plan.outfits.outdoor.description,desc);assert.ok(!plan.outfits.outdoor.image&&!plan.outfits.outdoor.id);
      assert.equal(Schedule.currentState(s,id,at).outfit,desc);assert.ok(background(f,at).includes('当前穿着：'+desc));
      assert.equal(Schedule.currentState(s,id,at+3600000).outfit,'居家服');
      assert.equal(Schedule.currentState(s,id,at+2*3600000).outfit,'运动套装');
      assert.equal(Schedule.currentState(s,id,at+3*3600000).outfit,desc);
      for(const i of [0,2,3,5])assert.deepEqual(plan.slots[i].outfitSnapshot,snapshots[i]);
      assert.deepEqual(plan.originalSlots,old.originalSlots);assert.equal(clothes.outdoor.id,'外出旧衣');
    }
  }
});
test('F-29 changing just the short outfit through raw slots does not alter the previous outdoor period',()=>{
  const f=fixture(),{s,id}=f,slots=[{start:'07:00',end:'12:00',activity:'工作',outfitType:'outdoor'},
    {start:'12:00',end:'14:00',activity:'散步',outfitType:'outdoor'},{start:'14:00',end:'22:00',activity:'回家',outfitType:'home'}];
  Schedule.saveForRole(s,id,{outfit:'黄色上衣',slots},at-3600000);
  const plan=Schedule.saveForRole(s,id,{outfit:'蓝色上衣',slots},at);
  assert.equal(plan.slots.find(x=>x.activity==='工作').outfitSnapshot.description,'黄色上衣');
  assert.equal(Schedule.currentState(s,id,at).outfit,'蓝色上衣');
  const unchanged=Schedule.saveForRole(s,id,{outfit:'蓝色上衣',slots,mood:'开心'},at+3000);
  assert.equal(unchanged.slots.find(x=>x.activity==='工作').outfitSnapshot.description,'黄色上衣');
  assert.equal(Schedule.currentState(s,id,at+3000).outfit,'蓝色上衣');
});

async function server(t){
  const {s,id}=fixture(),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-b3-'));
  let app,cookie='',csrf='',base;
  const start=async()=>{app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[]});
    base='http://127.0.0.1:'+(await app.listen()).port;};
  t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  const request=async(route,data,expected=200)=>{
    const res=await fetch(base+route,{method:data?'POST':'GET',headers:{Cookie:cookie,...(data?{Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf}:{})},body:data?JSON.stringify(data):undefined});
    const result=await res.json();
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(result.csrfToken)csrf=result.csrfToken;
    assert.equal(res.status,expected,route+' '+(data?.action||''));return result;
  };
  await start();await request('/api/setup',{password:require('node:crypto').randomUUID(),displayName:'穿搭验收'});
  return {id,request,save:(action,fields,expected)=>request('/api/engine/schedule',{roleId:id,action,...fields},expected),
    wardrobe:async()=>(await request('/api/engine/schedule?roleId='+id)).view.wardrobe,
    restart:async()=>{await app.close();await start();await request('/api/status');}};
}
test('F-38 update requires an existing item owned by this friend and cannot insert by mistake',async t=>{
  const f=await server(t),item={description:'雨衣'};
  await f.save('addWardrobe',{item});await f.save('addWardrobe',{item});
  const [before]=await f.wardrobe();assert.equal((await f.wardrobe()).length,1);
  for(const itemId of [undefined,null,'','   ','unknown']){
    await f.save('updateWardrobe',{itemId,item:{...before,description:'不是新衣'}},400);
    assert.deepEqual(await f.wardrobe(),[before]);
  }
  for(let i=0;i<2;i++)await f.save('updateWardrobe',{itemId:before.id,item:{description:'蓝色雨衣'}});
  const after=await f.wardrobe();assert.equal(after.length,1);assert.equal(after[0].description,'蓝色雨衣');
  await f.save('addWardrobe',{item:{id:before.id,description:'额外新衣'}});
  const rows=await f.wardrobe();assert.equal(rows.length,2);assert.notEqual(rows[0].id,rows[1].id);
  assert.deepEqual(rows[0],after[0]);await f.restart();assert.deepEqual(await f.wardrobe(),rows);
});
test('F-39 album rejects nonexistent dates while valid empty days and month browsing remain successful',async t=>{
  const {id,request}=await server(t),album='/api/engine/life/album?roleId='+id;
  for(const date of ['2026-02-29','2026-02-31','2028-02-30','2028-04-31','1900-02-29','2024-00-01','2020-12-00','2020-1-1'])
    await request(album+'&day='+date,undefined,400);
  for(const date of ['2026-02-28','2028-02-29','2000-02-29','2028-04-30','2028-05-31']){
    const r=await request(album+'&day='+date);assert.equal(r.total,0);assert.deepEqual(r.items,[]);
  }
  for(const query of ['','&day=','&month=2028-02'])assert.ok((await request(album+query)).months);
  await request(album+'&month=2028-13',undefined,400);
});
test('F-40 single and imported descriptions have the same 2000-character limit and survive reopening',async t=>{
  const f=await server(t);
  for(const size of [400,401,2000,2001]){
    const description='衣'.repeat(size);
    await f.save('addWardrobe',{item:{description}},size>2000?400:200);
    if(size>2000)assert.throws(()=>Wardrobe.normalizeItem({description}),/2000/);
    else assert.equal(Wardrobe.normalizeItem({description}).description,description);
  }
  await f.restart();assert.deepEqual((await f.wardrobe()).map(x=>x.description.length),[400,401,2000]);
});
test('F-42 deletion, shutdown and restart are isolated for equal friend IDs, including fresh state snapshots',async t=>{
  t.mock.method(Models,'hasReadyChatModel',()=>true);
  t.mock.timers.enable({apis:['setTimeout']});
  const {s,id}=fixture();S.message(s,s.roles[0],'user','把今天日程调整到下午','text',{status:'sent'});
  Schedule.saveForRole(s,id,{slots:[{start:'00:00',end:'23:59',activity:'读书'}]});
  for(const clone of [false,true]){
    const register=()=>{
      const state=structuredClone(s),read=()=>clone?structuredClone(state):state;
      let calls=0,queued=0;
      const run=()=>Schedule.hooks.afterDeliver({getState:read,roleId:id,kind:'chat',text:'修改今天日程',mutate:write=>write(state),
        runBackground:async work=>{queued++;return work();},
        modelApi:{call:async()=>{calls++;return {message:{content:'{}'}};}}});
      run();return {state,read,run,busy:()=>Schedule.backgroundBusy(read),calls:()=>calls,queued:()=>queued,close:()=>Schedule.close(read)};
    };
    const a=register(),b=register(),c=register();
    try{
      assert.ok(a.busy()&&b.busy()&&c.busy());
      S.apply(a.state,'role.delete',{id});
      assert.equal(a.busy(),false);assert.equal(b.busy(),true);
      await c.close();c.run();assert.equal(c.busy(),false);
      const restarted=register(),unpolled=register();
      try{
        S.apply(unpolled.state,'role.delete',{id});
        t.mock.timers.tick(5000);await new Promise(resolve=>setImmediate(resolve));
        assert.deepEqual([a.calls(),b.calls(),c.calls(),restarted.calls()],[0,1,0,1]);
        assert.equal(unpolled.queued(),0);
      }finally{await Promise.all([restarted.close(),unpolled.close()]);}
    }finally{await Promise.all([a.close(),b.close(),c.close()]);}
  }
});

function wardrobeEditor(){
  const description=new EventTarget(),category=new EventTarget(),file={},pick={},recognize={},status={},submit={},pending=[];
  description.value='原描述';category.value='外出';
  const seasons=['春','夏','秋','冬'].map(value=>Object.assign(new EventTarget(),{value,checked:true}));
  const form={elements:{description,category},isConnected:true,querySelector:()=>submit,querySelectorAll:()=>seasons};
  file.form=form;
  const fields={form,'#schedule-image-file':file,'#schedule-image-status':status,'[data-schedule=pickImage]':pick,
    '[data-schedule=describeImage]':recognize,'[data-wardrobe-cancel]':{},'#schedule-image-preview':{}};
  const dialog=Object.assign(new EventTarget(),{open:true,setAttribute(){},querySelector:selector=>fields[selector]});
  const root={dataset:{lifeRoot:'a'}},overlay={append(){}};
  const document={createElement:()=>dialog,querySelector:key=>key==='[data-life-root]'?root:overlay};
  const window={PipiPicker:{select:()=>'',set:(target,value)=>{target.value=value;}},Pipi:{
    esc:value=>value,openChildDialog:()=>true,uploadImage:async file=>file.url,
    api:()=>{const gate=deferred();pending.push(gate);return gate.promise;}
  }};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/schedule-ui.js'),'utf8'),{window,document});
  window.PipiSchedule.openWardrobeEditor('a',{description:description.value,image:'first',category:category.value});
  function start(){
    const finished=recognize.onclick({target:recognize,currentTarget:recognize});
    const gate=pending.at(-1);
    return {complete:(value='模型识别')=>{gate.resolve({item:{description:value,category:'睡衣',seasons:['冬']}});return finished;},
      fail:()=>{gate.reject(Error('模拟识别失败'));return finished;}};
  }
  return {description,category,seasons,dialog,root,status,recognize,start,
    replace:async()=>{file.files=[{url:'second'}];await file.onchange();}};
}
test('F-03 recognition merges only untouched fields even if a user changes a field back to its initial value',async()=>{
  const e=wardrobeEditor(),first=e.start();
  e.description.value='手改';e.description.dispatchEvent(new Event('input'));
  e.category.value='运动';e.category.dispatchEvent(new Event('change'));
  e.category.value='外出';e.category.dispatchEvent(new Event('change'));
  await first.complete();
  assert.equal(e.status.textContent,'识别完成，请确认描述后保存。');
  assert.equal(e.description.value,'手改');assert.equal(e.category.value,'外出');
  assert.deepEqual(e.seasons.map(x=>x.checked),[false,false,false,true]);
  const second=e.start();e.seasons[0].checked=true;e.seasons[0].dispatchEvent(new Event('change'));
  await second.complete('第二次识别');
  assert.equal(e.status.textContent,'识别完成，请确认描述后保存。');
  assert.equal(e.description.value,'第二次识别');assert.equal(e.category.value,'睡衣');
  assert.deepEqual(e.seasons.map(x=>x.checked),[true,false,false,true]);
});
test('F-03 old image, switched friend, closed editor and failed requests cannot overwrite the latest draft',async()=>{
  const e=wardrobeEditor(),first=e.start();await e.replace();const next=e.start();
  await first.complete('已换图');assert.equal(e.description.value,'原描述');assert.equal(e.recognize.disabled,true);
  await next.fail();assert.equal(e.recognize.disabled,false);assert.match(e.status.textContent,/模拟识别失败/);
  await e.start().complete('新图');assert.equal(e.description.value,'新图');
  const other=e.start();e.root.dataset.lifeRoot='b';await other.complete('其他好友');
  assert.equal(e.description.value,'新图');
  const closed=wardrobeEditor(),request=closed.start();closed.dialog.open=false;
  await request.complete();assert.equal(closed.description.value,'原描述');
});
test('F-40 both wardrobe editors match the server description limit',()=>{
  assert.match(wardrobeEditor().dialog.innerHTML,/<textarea name="description"[^>]*maxlength="2000"/);
  assert.match(fs.readFileSync(path.join(__dirname,'../public/wardrobe-import.js'),'utf8'),/<textarea data-wardrobe-description[^>]*maxlength="2000"/);
});

test('F-40 Chrome keyboard input, clipboard paste and reopening the saved wardrobe draft at every boundary',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE
},async t=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.setContent('<div id="overlay"></div>');
  await page.evaluate(()=>{
    window.Pipi={
      esc:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;'),
      openChildDialog:dialog=>{dialog.showModal();return true;},
      closeChildDialog:()=>document.querySelector('dialog[open]').close(),
      api:async(path,payload)=>{window.saved=payload.item;return {};},
      toast:()=>{}
    };
    window.PipiPicker={select:()=>'<input type="hidden" name="category" value="外出">'};
  });
  await page.addScriptTag({path:path.join(__dirname,'../public/schedule-ui.js')});
  const field=page.locator('dialog[open] textarea[name=description]');
  const open=()=>page.evaluate(()=>window.PipiSchedule.openWardrobeEditor('friend',window.saved));
  for(const length of [400,401,2000,2001]){
    await open();
    const expected=Math.min(2000,length);
    await field.fill('a'.repeat(length-1));await field.press('End');await field.press('a');
    assert.equal((await field.inputValue()).length,expected);
    await field.evaluate((el,length)=>{
      const source=document.createElement('textarea');source.value='衣'.repeat(length);
      el.parentElement.append(source);source.select();
      if(!document.execCommand('copy'))throw Error('无法复制测试文本');
      source.remove();el.focus();el.select();
    },length);
    await page.keyboard.press(process.platform==='darwin'?'Meta+v':'Control+v');
    await page.waitForFunction(()=>document.querySelector('dialog[open] textarea').value.startsWith('衣'));
    assert.equal(await field.inputValue(),'衣'.repeat(expected));
    await page.locator('dialog[open] button[type=submit]').click();
    await field.waitFor({state:'detached'});await open();
    assert.equal(await field.inputValue(),'衣'.repeat(expected));
    await page.locator('dialog[open] [data-wardrobe-cancel]').click();
  }
});
