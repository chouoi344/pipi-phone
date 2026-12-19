// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const https=require('node:https');
const {EventEmitter}=require('node:events');
const weather=require('../lib/engine/schedule-weather.cjs');
const core=require('../lib/engine/schedule-core.cjs');
const {service}=require('../lib/engine/weather-service.cjs');
const day='2026-12-11',time=day+'T13:00',now=Date.parse(time+'Z'),key='fixture+credential&fake=1';
function setup(t,mode,token){
  for(const [name,value] of Object.entries({PIPI_WEATHER_MODE:mode,PIPI_OPEN_METEO_API_KEY:token,ALLOW_PRIVATE_PROVIDERS:undefined})){
    const prior=process.env[name];
    const set=v=>{if(v===undefined)delete process.env[name];else process.env[name]=v;};
    t.after(()=>set(prior));set(value);
  }
}
function reply(raw){
  if(new URL(raw).pathname==='/v1/search')return {results:[{name:'样例城',country_code:'CN',latitude:35,longitude:106}]};
  return {current:{time,temperature_2m:8,weather_code:61},
    daily:{time:[day],temperature_2m_min:[2],temperature_2m_max:[10],precipitation_probability_max:[86],weather_code:[61]},
    hourly:{time:[time],temperature_2m:[8],weather_code:[61],precipitation_probability:[86]}};
}
function assertCustomer(urls,hosts){
  assert.deepEqual(urls.map(v=>new URL(v).host),hosts.map(s=>'customer-'+s+'.open-meteo.com'));
  for(const raw of urls){
    const url=new URL(raw);
    assert.equal(url.protocol,'https:');
    assert.deepEqual(url.searchParams.getAll('apikey'),[key]);
    assert.equal(url.searchParams.has('fake'),false);
  }
}
test('未配置的个人模式保留两条原始路径，商用模式仅切换主机并附带凭据',async()=>{
  const personal=service(x=>x,{}),paid=service(x=>x,{PIPI_WEATHER_MODE:'commercial',PIPI_OPEN_METEO_API_KEY:key});
  for(const [method,args,host] of [['geocode',['大连 & 北京#?'],'geocoding-api'],['forecast',[30.2,121.4],'api']]){
    const url=personal[method](...args),customer=paid[method](...args);
    assert.equal(new URL(url).host,host+'.open-meteo.com');
    assert.equal(new URL(url).searchParams.has('apikey'),false);
    assertCustomer([customer],[host]);
    assert.equal(customer.split('&apikey=')[0].replace('customer-',''),url);
  }
});
test('商用地名与逐时天气同源切换，不把密钥写入日程或缓存',async t=>{
  setup(t,'commercial',key);
  const urls=[],requestJson=async url=>{urls.push(url);return reply(url);};
  const city='样例城&apikey=not-real';
  const data=await weather.resolveCityWeather(city,day,{},'',{now,requestJson});
  assertCustomer(urls,['geocoding-api','api']);
  assert.equal(new URL(urls[0]).searchParams.get('name'),city);
  assert.equal(data.temp,8);assert.equal(data.precipProb,86);assert.equal(data.summary,'小雨');
  assert.equal(data.periods.afternoon.precipProb,86);assert.equal(data.cacheEntry.entry.mode,'commercial');
  assert.doesNotMatch(JSON.stringify(data),/fixture|customer-api/);
  const result=await weather.resolveCityWeather(city,day,{[city]:data.cacheEntry.entry},'',{now:now+500,requestJson});
  assert.equal(result.source,'cache');assert.equal(urls.length,2);
});
test('切换模式后不借用旧缓存。商业端故障只沿用同模式旧值，无明文或编码后的请求地址',async t=>{
  setup(t,'personal');
  const urls=[],requestJson=async url=>{urls.push(url);return reply(url);};
  const old=await weather.resolveCityWeather('北京',day,{},'',{now,requestJson});
  delete old.cacheEntry.entry.mode;
  const cache={北京:old.cacheEntry.entry};
  assert.equal((await weather.resolveCityWeather('北京',day,cache,'',{now,requestJson})).source,'cache');
  assert.equal(urls.length,1);urls.length=0;
  process.env.PIPI_WEATHER_MODE='commercial';process.env.PIPI_OPEN_METEO_API_KEY=key;
  const fail=async url=>{urls.push(url);throw Error(url+' '+key);};
  const error=await weather.resolveCityWeather('北京',day,cache,'',{now,requestJson:fail});
  assert.equal(error.source,'unavailable');
  const data=await weather.resolveCityWeather('北京',day,cache,'',{now,requestJson});
  assert.equal(data.source,'open-meteo');
  const stale=await weather.resolveCityWeather('北京',day,{北京:data.cacheEntry.entry},'',{now,requestJson:fail,force:true});
  assert.equal(stale.stale,true);assert.equal(stale.source,'cache');assert.equal(stale.temp,8);
  assertCustomer(urls,['api','api','api']);
  assert.doesNotMatch(JSON.stringify([stale,error]),/fixture|apikey|open-meteo\.com/);
});
test('商业地名查询失败不会退回公共搜索、其他城市或免费预报',async t=>{
  setup(t,'commercial',key);
  const urls=[];
  const value=await weather.resolveCityWeather('未知示例市',day,{},'',{now,requestJson:async url=>{urls.push(url);throw Error(url);}});
  assertCustomer(urls,['geocoding-api']);
  assert.equal(value.source,'unavailable');assert.equal(value.city,'未知示例市');
  assert.doesNotMatch(JSON.stringify(value),/fixture|apikey/);
});
test('现行日程关闭天气时跳过有效缓存、强制刷新及联网，重新开启后仍能读取原缓存',async t=>{
  setup(t,'personal');
  const urls=[],requestJson=async url=>{urls.push(url);return reply(url);};
  const result=await weather.resolveCityWeather('北京',day,{},'',{now,requestJson});
  const cache={北京:result.cacheEntry.entry},before=structuredClone(cache);
  assert.equal(urls.length,1);
  for(const force of [false,true]){
    const disabled=await weather.resolveCityWeather('北京',day,cache,'',{now,requestJson,force,enabled:false});
    assert.equal(disabled.source,'seasonal');
    assert.equal(disabled.cacheEntry,null);
    assert.deepEqual(cache,before);
  }
  assert.equal((await weather.resolveCityWeather('北京',day,cache,'',{now,requestJson,enabled:true})).source,'cache');
  assert.equal(urls.length,1);
});
test('旧查询路径的备用城市也只访问商业接口',async t=>{
  setup(t,'commercial',key);
  const urls=[],cache={};
  t.mock.method(https,'get',(url,_opts,callback)=>{
    urls.push(url);
    const resp=new EventEmitter(),req=new EventEmitter();
    resp.statusCode=200;callback(resp);
    const result=urls.length===1?{results:[]}:reply(url);
    resp.emit('data',Buffer.from(JSON.stringify(result)));resp.emit('end');
    return req;
  });
  const result=await core.resolveCityWeather('广东样例城',day,cache);
  assert.equal(result.temp,8);assert.equal(result.city,'广州');
  assertCustomer(urls,['geocoding-api','geocoding-api','api']);
  assert.equal(new URL(urls[2]).searchParams.get('forecast_days'),'1');
  assert.doesNotMatch(JSON.stringify(cache),/fixture|apikey/);
});
test('离线、配置错拼、商业密钥缺失或错误组合均停止两条联网路径',async t=>{
  setup(t,'offline');
  let requests=0;
  const trap=()=>{requests++;throw Error('no network');};
  t.mock.method(https,'get',trap);
  for(const [mode,token] of [['offline',key],['commercial',''],['commercial','bad key'],['commerical',''],['personal',key]]){
    process.env.PIPI_WEATHER_MODE=mode;process.env.PIPI_OPEN_METEO_API_KEY=token;
    const result=await weather.resolveCityWeather('北京',day,{},'',{now,requestJson:trap,force:true});
    assert.equal(result.source,'seasonal');assert.equal(result.cacheEntry,null);
    assert.equal((await core.resolveCityWeather('北京',day)).source,'seasonal');
  }
  process.env.PIPI_WEATHER_MODE='commercial';
  assert.equal((await weather.resolveCityWeather('北京',day,{},'',{now,requestJson:trap,enabled:false})).source,'seasonal');
  assert.equal(requests,0);
});
test('实际日程路由从服务端取密钥，断网刷新和导出资料都不含请求凭据',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {createApp}=require('../scripts/sample-data.cjs');
  const providers=require('../lib/providers.cjs');
  const calls=[];
  let outage=false;
  setup(t,'commercial',key);
  t.mock.method(providers,'request',async(c,route,options)=>{
    const url=c.baseUrl+route;
    calls.push(url);
    assert.equal(options.anonymous,true);
    if(outage)throw Error(url);
    const businessDay=require('../lib/engine/modules/schedule.cjs').view(setupData.state,roleId).today;
    const fixture=reply(url);
    return JSON.parse(JSON.stringify(fixture).replaceAll(day,businessDay));
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-weather-modes-'));
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,demoModel:true,mediaTimers:false});
  t.after(async()=>{await app.close();fs.rmSync(dir,{recursive:true,force:true});});
  const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
  let cookie='',csrf='';
  async function request(route,body){
    const response=await fetch(origin+route,{method:body?'POST':'GET',
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf},
      body:body?JSON.stringify(body):undefined});
    const raw=await response.text();
    assert.doesNotMatch(raw,/fixture(?:\+|%2B)credential|customer-api\.open-meteo|apikey=/);
    const data=JSON.parse(raw);
    assert.equal(response.status,200,data.error);
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    if(data.csrfToken)csrf=data.csrfToken;
    return data;
  }
  const setupData=await request('/api/setup',{password:'Isolated-Weather-Test2026!',displayName:'天气测试'});
  const roleId=setupData.state.roles[0].id;
  const schedule=(action,settings)=>request('/api/engine/schedule',{roleId,action,settings});
  await schedule('saveSettings',{enabled:true,weatherEnabled:true,city:'广州',autoGenerate:false});
  assert.equal((await schedule('refreshWeather')).result.source,'open-meteo');
  outage=true;
  const stale=await schedule('refreshWeather');
  assert.equal(stale.result.source,'cache');assert.equal(stale.result.stale,true);
  await request('/api/backup');
  process.env.PIPI_WEATHER_MODE='offline';
  assert.equal((await schedule('refreshWeather')).result.source,'seasonal');
  assertCustomer(calls,['api','api']);
});
