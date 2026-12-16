// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const os=require('node:os'),{randomUUID}=require('node:crypto');
const S=require('../lib/state.cjs'),Panel=require('../lib/engine/life-panel.cjs');

function fixture(){
  const s=S.initial();
  s.settings.timezone='UTC';
  for(const name of ['甲','乙','丙'])S.apply(s,'role.save',{name,momentsAutoEnabled:false});
  const [a,b,c]=s.roles;
  c.permissions.hideTheirMoments=true;
  const add=(id,authorId,visibility,day='2026-02-03')=>{
    const createdAt=Date.parse(day+'T12:00:00Z')+s.moments.length*1000;
    s.moments.push({id,authorId,visibility,content:id,createdAt,likes:[],comments:[],images:[]});
  };
  add('older',a.id,'all','2026-01-11');
  add('one',a.id,undefined);
  add('secret-empty',a.id,[]);
  add('two',a.id,'all');
  add('three',a.id,{exclude:[b.id]});
  add('four',a.id,'all');
  add('secret-partial',a.id,[b.id]);
  add('five',a.id,'all');
  add('secret-month',a.id,[],'2026-03-01');
  add('other',b.id,'all');
  add('secret-friend',c.id,'all');
  add('own-private','me',[]);
  const hidden=s.moments.find(post=>post.id==='secret-empty');
  hidden.mentions=['me'];
  hidden.comments=[{id:'reply',authorId:a.id,content:'secret-comment',createdAt:hidden.createdAt}];
  const state=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},S.initial(),{restore:true});
  return {state,id:a.id,other:b.id};
}

function features(state){
  const window={Pipi:{getState:()=>state,esc:String,avatar:()=>'',icons:{}},PipiMomentVisibility:require('../public/moment-visibility.js')};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/features.js'),'utf8'),{window,document:{querySelector:()=>null},clearTimeout});
  return window.PipiFeatures;
}

test('生活页先按本人可见范围筛选，再计算月份、日期、总数和页码',()=>{
  const {state,id}=fixture();
  const page=Panel.momentPage(state,id);
  assert.deepEqual(page.months,[{month:'2026-01',count:1},{month:'2026-02',count:5}]);
  assert.deepEqual([page.month,page.page,page.pages,page.total,page.restricted],['2026-02',1,2,5,false]);
  assert.deepEqual(page.items.map(row=>row.post.id),['five','four','three','two']);
  assert.ok(page.items.every(row=>row.dayCount===5));
  const last=Panel.momentPage(state,id,{month:'2026-03',page:99});
  assert.deepEqual([last.month,last.page,last.items.map(row=>row.post.id)],['2026-02',2,['one']]);
  assert.equal(last.items[0].dayCount,5);
  assert.doesNotMatch(JSON.stringify([page,last]),/secret-/);
  assert.equal(Panel.momentPage(state,id,{month:'2026-01'}).items[0].post.id,'older');
});

test('旧数据缺省、名单和排除名单与朋友圈一致，不把好友 ID 当作本人',()=>{
  const {state,id,other}=fixture(),ui=features(state);
  const post=state.moments[0];
  state.moments=[post];
  for(const [visibility,allowed] of [[undefined,true],['all',true],[[],false],[[other],false],[['me',other],true],[{exclude:['me']},false],[{exclude:[other]},true]]){
    post.visibility=visibility;
    const page=Panel.momentPage(state,id);
    assert.equal(ui.visibleMoment(post),allowed);
    assert.equal(page.total,Number(allowed));
    assert.equal(page.months.length,Number(allowed));
    assert.equal(page.items.length,Number(allowed));
  }
});

test('黑名单、仅聊天和不看对方动态覆盖公开名单，恢复权限后原记录仍在',()=>{
  const {state,id}=fixture(),role=S.role(state,id),ui=features(state);
  for(const permission of ['blocked','onlyChat','hideTheirMoments']){
    role.permissions={[permission]:true};
    const page=Panel.momentPage(state,id,{page:2});
    assert.deepEqual([page.restricted,page.total,page.month,page.months,page.items,page.page,page.pages],[true,0,'',[],[],1,1]);
    assert.equal(ui.visibleMoment(state.moments[0]),false);
  }
  role.permissions={hideMyMoments:true};
  assert.equal(Panel.momentPage(state,id).total,5);
  assert.equal(state.moments.length,12);
});

test('生活页保存与预览返回的公开状态不夹带隐藏正文、提醒或发圈记录，备份不变',async()=>{
  const {state,id,other}=fixture();
  state.engine.data.lifeMoments={records:{[other]:null,[id]:{
    hidden:{momentId:'secret-empty',decision:{text:'secret-decision'},caption:'secret-caption'},
    visible:{momentId:'five',decision:{text:'保留的记录'}}
  }}};
  const ctx={getState:()=>state,mutate:fn=>({value:fn(state),state}),runtime:{}};
  for(const preview of [false,true]){
    const body=preview?{roleId:id,action:'saveMoments',values:{enabled:false}}:
      {roleId:id,action:'saveConfiguration',sections:{basic:{bio:'保存设置'}}};
    const result=await Panel.act(body,{...ctx,preview});
    assert.doesNotMatch(JSON.stringify(result),/secret-/);
    assert.deepEqual(result.state.moments.map(post=>post.id),['older','one','two','three','four','five','other','own-private']);
    assert.equal(result.state.engine.data.lifeMoments.records[id].visible.decision.text,'保留的记录');
  }
  assert.equal(state.moments.length,12);
  assert.equal(state.engine.data.lifeMoments.records[id].hidden.caption,'secret-caption');
  assert.equal(S.backupState(state).moments.length,12);
  assert.ok(state.momentNotifications.some(n=>n.momentId==='secret-empty'));
});

test('受限动态提及本人不在朋友圈显示未读条，可见动态仍可提醒',()=>{
  const {state}=fixture(),ui=features(state);
  assert.doesNotMatch(ui.render('moments'),/secret-|moment-unread-pill/);
  state.moments.find(post=>post.id==='five').mentions=['me'];
  S.notifications(state);
  assert.match(ui.render('moments'),/data-count="1"/);
});

test('生活页翻页、保存和重启不泄露受限动态，权限收紧后迟到的旧页不能重新显示',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const {createApp}=require('../server.cjs');
  const {state,id}=fixture(),password=randomUUID();
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-b4-'));
  let app,browser,release;
  t.after(async()=>{
    release?.();
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dataDir),/^pipi-b4-\w{6}$/);
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  async function start(setup){
    app=createApp({host:'127.0.0.1',port:0,dataDir,mediaTimers:false,providerUrlAllowlist:[],...(setup?{initialState:()=>state}:{})});
    await app.listen();
    const base='http://127.0.0.1:'+app.server.address().port;
    const ctx=await browser.newContext({baseURL:base,viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    const auth=await ctx.request.post(setup?'/api/setup':'/api/login',{headers:{Origin:base},data:{password}});
    assert.equal(auth.status(),200);
    return ctx;
  }
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const ctx=await start(true),page=await ctx.newPage(),errors=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  const endpoint='/api/engine/life',feedPath=endpoint+'/moments';
  const feed=async context=>{
    const response=await context.request.get(feedPath+'?roleId='+id);
    assert.equal(response.status(),200);
    const result=await response.json();
    assert.doesNotMatch(JSON.stringify(result),/secret-/);
    return result;
  };
  const initial=await feed(ctx);
  assert.deepEqual([initial.total,initial.pages,initial.month],[5,2,'2026-02']);
  await page.goto('/');
  await page.locator('#view[data-route=chats]').waitFor();
  await page.evaluate(id=>Pipi.showView('role-config',id),id);
  await page.locator('#view [data-life-action=saveAll]:enabled').waitFor();
  await page.locator('#view [data-life-category=moments]').click();
  const panel=page.locator('#view .life-moment-feed'),posts=panel.locator('.life-feed-text');
  await panel.getByText('five',{exact:true}).waitFor();
  assert.deepEqual(await posts.allTextContents(),['five','four','three','two']);
  assert.doesNotMatch(await panel.innerHTML(),/secret-/);
  await panel.locator('[data-life-action=momentMonths]').click();
  assert.deepEqual(await page.locator('#overlay [data-album-month]').evaluateAll(rows=>rows.map(row=>row.dataset.albumMonth)),['2026-01','2026-02']);
  await page.locator('#overlay [data-album-month="2026-02"]').click();
  await panel.locator('[data-moment-page="2"]').click();
  await panel.getByText('one',{exact:true}).waitFor();
  assert.deepEqual(await posts.allTextContents(),['one']);
  await page.locator('#view [data-life-scope=moments] [data-life-field=dailyMax]').fill('3');
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');
  await page.locator('#view [data-life-action=saveAll]').click();
  const response=await saved;
  assert.equal(response.status(),200);
  const value=await response.json();
  assert.equal(value.view.moments.settings.dailyMax,3);
  assert.doesNotMatch(JSON.stringify(value),/secret-/);
  await panel.getByText('one',{exact:true}).waitFor();

  // Hold a response issued under the old permissions while the user hides this friend.
  let received;
  const fetched=new Promise(resolve=>{received=resolve;}),resume=new Promise(resolve=>{release=resolve;});
  await page.route('**/life/moments?**page=1',async route=>{
    const old=await route.fetch();
    received();
    await resume;
    await route.fulfill({response:old});
  },{times:1});
  await panel.locator('[data-moment-page="1"]').click();
  await fetched;
  await page.evaluate(async id=>{await Pipi.act('role.save',{id,permissions:{hideTheirMoments:true}});Pipi.refresh();},id);
  assert.equal(await posts.count(),0);
  release();
  await panel.getByText('当前好友的朋友圈不可见').waitFor();
  assert.equal(await posts.count(),0);
  assert.deepEqual(errors,[]);
  await ctx.close();
  await app.close();
  const reopened=await start(false),result=await feed(reopened);
  assert.deepEqual([result.restricted,result.total,result.months,result.items],[true,0,[],[]]);
  const backup=await (await reopened.request.get('/api/backup')).json();
  assert.equal(backup.state.moments.length,12);
  assert.ok(backup.state.moments.some(post=>post.id==='secret-empty'&&post.comments[0].content==='secret-comment'));
  await reopened.close();
});
