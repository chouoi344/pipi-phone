// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const W=require('../lib/engine/schedule-weather.cjs'),Core=require('../lib/engine/schedule-core.cjs');
const day='2026-12-20',start=Date.parse(day+'T01:00Z'),hour=3600000;
const modified=new Date(start-hour).toUTCString();
function series(){
  return {properties:{timeseries:[[-10,45,'rain'],[-9,3,'fog'],[0,12.5,'partlycloudy_day'],[1,14,'fair'],[3,17,'rainshowers'],[4,18,'rain'],[5,15,'snow'],[14,8,'clearsky_night'],[15,-5,'heavysnow'],[18,6,'fair']].map(([offset,temp,symbol_code])=>({
    time:new Date(start+offset*hour).toISOString(),
    data:{instant:{details:{air_temperature:temp}},next_1_hours:{summary:{symbol_code},details:{precipitation_amount:0}}}
  }))}};
}
async function upstream(t){
  for(const k of ['PIPI_WEATHER_MODE','PIPI_OPEN_METEO_API_KEY','PIPI_WEATHER_USER_AGENT']){
    const prev=process.env[k];
    t.after(()=>{if(prev===undefined)delete process.env[k];else process.env[k]=prev;});
    delete process.env[k];
  }
  const calls=[],original=global.fetch;
  const mock={calls,status:200,headers:{'Last-Modified':modified},body:series()};
  const server=http.createServer((req,res)=>{
    calls.push({url:req.url,headers:req.headers});
    if(mock.status==='timeout')return;
    if(mock.status==='disconnect')return req.socket.destroy();
    if(mock.status==='redirect'){
      mock.status=200;
      res.writeHead(307,{Location:mock.location});res.end();return;
    }
    res.writeHead(mock.status,mock.headers);res.end(JSON.stringify(mock.body));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();delete global.__pipiWeather;});
  const urls=[];mock.urls=urls;
  t.mock.method(global,'fetch',(raw,init)=>{
    const url=new URL(raw);urls.push(url);
    assert.equal(url.origin,'https://api.met.no');
    return original('http://127.0.0.1:'+server.address().port+url.pathname+url.search,init);
  });
  t.after(()=>assert.ok(urls.every(url=>url.hostname==='api.met.no'),'no Open-Meteo or geocoding requests'));
  mock.read=(city='北京',now=start,cache={},opts={})=>W.resolveCityWeather(city,day,cache,'',{now,force:true,...opts});
  return mock;
}
test('出厂仅请求本地坐标的 MET 预报，自动标明版本和联系地址，历史 personal 平滑迁移',async t=>{
  const m=await upstream(t);
  for(const [city,coords] of [['北京','39.904,116.4075'],['杭州','30.2741,120.1551'],['广州','23.1292,113.2644'],['成都','30.5723,104.0665']]){
    if(city==='广州')process.env.PIPI_WEATHER_MODE='personal';
    if(city==='杭州')process.env.PIPI_WEATHER_USER_AGENT='undici';
    if(city==='成都')process.env.PIPI_WEATHER_USER_AGENT='contact@example.org';
    const w=await m.read(city);
    assert.equal(w.source,'metno');assert.equal(w.summary,'多云');
    assert.deepEqual([w.temp,w.tempMin,w.tempMax,w.precipProb],[12.5,3,18,null]);
    const req=m.calls.at(-1),[lat,lon]=coords.split(',');
    assert.equal(req.url,'/weatherapi/locationforecast/2.0/compact?lat='+lat+'&lon='+lon);
    assert.ok(req.headers['user-agent'].startsWith('PipiPhone/'+require('../package.json').version+' '));
    assert.ok(req.headers['user-agent'].includes(city==='成都'?'contact@example.org':'https://github.com/chouoi344/pipi-phone'));
  }
  assert.equal(m.calls.length,4);
});
test('并发、别名、旧路径和强制刷新共用预报，3 小时后条件复验 304，重新计时',async t=>{
  const m=await upstream(t);
  const [first]=await Promise.all(Array.from({length:20},(_,i)=>m.read(i%2?'北京市':'北京')));
  t.mock.method(Date,'now',()=>start);
  assert.equal((await Core.resolveCityWeather('北京',day)).temp,12.5);
  const {key,entry}=first.cacheEntry,cache={[key]:structuredClone(entry)};
  assert.equal((await m.read('北京',start+hour,cache)).temp,14);
  for(let i=0;i<20;i++)assert.equal((await m.read('北京',start+3*hour-1,cache)).source,'cache');
  assert.equal(m.calls.length,1);
  m.status=304;
  const next=await m.read('北京',start+3*hour,cache);
  assert.equal(next.temp,17);assert.equal(next.source,'cache');assert.equal(next.stale,false);
  assert.equal(m.calls[1].headers['if-modified-since'],modified);
  assert.equal(next.cacheEntry.entry.expiresAt,start+6*hour);
  assert.equal((await m.read('北京',start+5*hour,cache)).temp,15);
  assert.equal(m.calls.length,2);
});
test('更晚的 Expires 跨日和冷启动有效，海外按当地日期选择时段',async t=>{
  const m=await upstream(t);
  m.headers.Expires=new Date(start+20*hour).toUTCString();
  const first=await m.read();
  const {key,entry}=first.cacheEntry;
  const again=await m.read('北京市',start+15*hour,{[key]:JSON.parse(JSON.stringify(entry))},{currentDay:true,requestJson:(...args)=>fetch(...args)});
  assert.equal(again.day,'2026-12-21');assert.equal(again.temp,-5);assert.equal(again.tempMax,6);assert.equal(m.calls.length,1);
  for(const city of ['东京','首尔','伦敦','纽约','巴黎','悉尼','新加坡'])assert.ok(W.localCoordinates(city)?.timezone,city);
  const ny=await m.read('纽约',start,{}, {currentDay:true,timezone:'Asia/Shanghai'});
  assert.equal(ny.day,'2026-12-19');assert.equal(ny.temp,12.5);assert.equal(ny.tempMax,45);
  assert.equal((await m.read('北京',start+20*hour,{}, {currentDay:true})).summary,'少云');
  assert.equal(m.calls.length,3);
});
test('未收录、虚构地区和关闭开关、离线模式、安卓退到后台均不联网',async t=>{
  const m=await upstream(t);
  for(const city of ['天行市','浙江省虚构乡','北京市不存在镇','Unknown City',''])assert.equal((await m.read(city)).source,'seasonal');
  assert.equal((await m.read('杭州',start,{}, {enabled:false})).source,'seasonal');
  assert.equal((await Core.resolveCityWeather('天行市',day)).source,'seasonal');
  global.__pipiWeather={isForeground:()=>false};
  assert.equal((await m.read()).source,'seasonal');delete global.__pipiWeather;
  process.env.PIPI_WEATHER_MODE='offline';
  assert.equal((await m.read()).source,'seasonal');assert.equal(m.urls.length,0);
});
test('符号含昼夜和极昼后缀，逐时缺失可读 6 小时与 12 小时预报',async t=>{
  const m=await upstream(t),{description}=require('../lib/engine/metno.cjs');
  for(const [code,value] of Object.entries({clearsky:'晴',fair:'少云',partlycloudy:'多云',cloudy:'阴',fog:'雾',lightrain:'小雨',rain:'中雨',heavyrain:'大雨',rainshowers:'阵雨',lightrainandthunder:'雷阵雨',rainandthunder:'雷阵雨',lightsleet:'小雨夹雪',sleet:'雨夹雪',lightsnow:'小雪',snow:'中雪',heavysnow:'大雪',heavysnowshowersandthunder:'雷阵雪'})){
    for(const suffix of ['','_day','_night','_polartwilight'])assert.equal(description(code+suffix),value);
  }
  for(const [i,k] of [[2,'next_6_hours'],[3,'next_12_hours']]){
    const data=m.body.properties.timeseries[i].data;
    data[k]=data.next_1_hours;delete data.next_1_hours;
  }
  assert.equal((await m.read()).summary,'多云');assert.equal((await m.read('北京',start+hour)).summary,'少云');
});
for(const status of [429,503,'timeout'])test(String(status)+' 同日缓存沿用，无缓存静默模拟，冷却不重复请求，不污染对话',async t=>{
  const m=await upstream(t);
  await m.read();m.status=status;
  if(status===429)m.headers['Retry-After']='7200';
  const at=start+4*hour;
  const tick=Date.now();
  const [stale,empty]=await Promise.all([m.read('北京',at),m.read('广州',at)]);
  assert.equal(stale.source,'cache');assert.equal(stale.stale,true);assert.equal(stale.temp,18);
  assert.equal(empty.source,'seasonal');assert.equal(empty.summary,'季节模拟天气');
  for(const w of [stale,empty])assert.doesNotMatch(Core.buildLifeInjection({weather:w,dayKey:day,nowHm:'13:00'}),/429|503|Error|获取失败|timeout|接口|api\.met/);
  const n=m.calls.length;
  for(let i=0;i<10;i++)await m.read('北京',at+1000);
  if(status===429)await m.read('杭州',at+hour);
  assert.equal(m.calls.length,n);assert.equal(n,3);
  if(status==='timeout')assert.ok(Date.now()-tick>=6900&&Date.now()-tick<9000);
});
test('Retry-After 支持 HTTP 日期，失败不从前一日挪用温度',async t=>{
  const m=await upstream(t);await m.read();
  m.status=503;m.headers['Retry-After']=new Date(start+18*hour).toUTCString();
  const w=await m.read('北京',start+15*hour,{}, {currentDay:true});
  assert.equal(w.source,'seasonal');await m.read('成都',start+17*hour);assert.equal(m.calls.length,2);
  m.status=200;delete m.headers['Retry-After'];await m.read('北京',start+18*hour,{}, {currentDay:true});assert.equal(m.calls.length,3);
});
test('安卓构建、Java 到 Node、Compose 默认一致，单机不带客户密钥',()=>{
  const read=file=>fs.readFileSync(file,'utf8');
  assert.match(read('android/app/build.gradle'),/pipiLocalWeatherMode'\).orElse\('metno'\)/);
  assert.match(read('android/app/src/main/java/com/pipiphone/app/LocalNodeServer.java'),/put\("weatherMode",BuildConfig.LOCAL_WEATHER_MODE\)/);
  const js=read('android/app/src/main/assets/start-local-node.js');
  assert.match(js,/config\.weatherMode\?\?'metno'/);assert.match(js,/delete process\.env\.PIPI_OPEN_METEO_API_KEY/);
  assert.match(read('compose.yaml'),/PIPI_WEATHER_MODE:-metno/);
});

test('日程生成、穿搭预选、聊天与连续刷新共用同一坐标的逐时预报',async t=>{
  const m=await upstream(t);
  const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs');
  const s=S.initial();R.ensure(s);
  s.settings.timezone='Asia/Shanghai';S.apply(s,'role.save',{name:'书店店员',city:'杭州'});
  const roleId=s.roles[0].id;
  Schedule.saveSettings(s,roleId,{enabled:true,weatherEnabled:true,autoGenerate:false,surpriseProbability:0},start);
  Schedule.saveProfile(s,roleId,{...Object.fromEntries(require('../lib/engine/schedule-data.cjs').PROFILE_FIELDS.map(k=>[k,'常规'])),identity:'书店店员'});
  const raw={outfit:'灰色针织衫',mood:'轻松',daySummary:'在书店忙碌',slots:Array.from({length:12},(_,i)=>({
    start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'整理书架'
  }))};
  const prompt=[],opts={roleId,now:()=>start,mutate:fn=>fn(s),modelApi:{call:async(_,args)=>{
    prompt.push(args.messages);return {message:{content:JSON.stringify(raw)}};
  }}};
  const plan=await Schedule.generateForRole(s,opts);
  assert.match(JSON.stringify(prompt),/杭州 多云 3~18℃/);
  assert.equal(Core.temperatureSafe('短袖短裤',plan.weather),false);
  for(let i=0;i<8;i++)await Schedule.refreshWeather(s,opts);
  const live=Schedule.currentState(s,roleId,start+hour).weather;
  assert.equal(live.temp,14);assert.equal(live.provider,'metno');assert.equal(m.calls.length,1);
  assert.match(Core.buildLifeInjection({weather:live,nowHm:'10:00',dayKey:day}),/杭州 少云 14℃/);
  assert.equal(prompt.length,1);
  Schedule.saveSettings(s,roleId,{city:'天行市'},start);
  const fallback=await Schedule.generateForRole(s,{...opts,force:true});
  assert.equal(fallback.weather.source,'seasonal');assert.equal(m.calls.length,1);
  assert.doesNotMatch(JSON.stringify(prompt),/api\.met\.no|Error|请求失败|超时/);
});
test('只跟随同源 HTTPS 重定向，断线、403 和坏响应不泄露错误文本',async t=>{
  const m=await upstream(t);
  m.status='redirect';m.location='/weatherapi/locationforecast/2.0/compact?lat=39.904&lon=116.4075';
  assert.equal((await m.read()).source,'metno');
  assert.equal(m.calls.length,2);assert.equal(m.calls[0].headers['user-agent'],m.calls[1].headers['user-agent']);
  m.location='https://api.open-meteo.com/v1/forecast';
  for(const [city,status] of [['杭州','redirect'],['广州','disconnect'],['成都',403],['纽约',200]]){
    m.status=status;m.body={error:'fixture'};
    const w=await m.read(city);assert.equal(w.source,'seasonal');assert.doesNotMatch(JSON.stringify(w),/fixture|https:|403/);
  }
  assert.equal(m.urls.length,6);
});
