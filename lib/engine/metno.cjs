// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {version}=require('../../package.json');
const T=require('./time.cjs');
const endpoint='https://api.met.no/weatherapi/locationforecast/2.0/compact';
const HOUR=3600000;
const symbols={
  clearsky:'晴',fair:'少云',partlycloudy:'多云',cloudy:'阴',fog:'雾',
  lightrain:'小雨',rain:'中雨',heavyrain:'大雨',lightrainshowers:'小阵雨',rainshowers:'阵雨',heavyrainshowers:'强阵雨',
  lightsleet:'小雨夹雪',sleet:'雨夹雪',heavysleet:'强雨夹雪',lightsleetshowers:'阵性雨夹雪',sleetshowers:'阵性雨夹雪',heavysleetshowers:'强阵性雨夹雪',
  lightsnow:'小雪',snow:'中雪',heavysnow:'大雪',lightsnowshowers:'小阵雪',snowshowers:'阵雪',heavysnowshowers:'强阵雪'
};
function description(code){
  const name=String(code||'').replace(/_(?:day|night|polartwilight)$/,'');
  if(name.endsWith('andthunder'))return name.includes('snow')?'雷阵雪':name.includes('sleet')?'雷雨夹雪':'雷阵雨';
  return Object.hasOwn(symbols,name)?symbols[name]:'天气不明';
}
function agent(){
  const contact=process.env.PIPI_WEATHER_USER_AGENT?.trim()||'';
  const valid=/^[\x20-\x7e]{1,256}$/.test(contact)&&/https?:\/\/[\w.-]+\.\w+|[\w.+-]+@[\w.-]+\.\w+/i.test(contact);
  return 'PipiPhone/'+version+' ('+(valid?contact:'+https://github.com/chouoi344/pipi-phone')+')';
}
function parse(body,timezone){
  const rows=[];
  for(const {time,data} of body?.properties?.timeseries||[]){
    const at=Date.parse(time),temp=data?.instant?.details?.air_temperature;
    if(!Number.isFinite(at)||!Number.isFinite(temp))continue;
    const span=[data.next_1_hours,data.next_6_hours,data.next_12_hours].find(s=>s?.summary?.symbol_code);
    const prob=span?.details?.probability_of_precipitation;
    const p=T.parts(at,timezone);
    // Compact normally supplies millimetres, not a percentage. Do not invent a probability.
    rows.push({at,time:new Date(Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)).toISOString().slice(0,16),
      temp,summary:description(span?.summary?.symbol_code),precipProb:Number.isFinite(prob)?prob:null});
  }
  if(!rows.length)throw Error('Empty forecast');
  return rows.sort((a,b)=>a.at-b.at);
}
async function readJson(response){
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>1024*1024)throw Error('Forecast too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function retryTime(value,now){
  if(!value)return 0;
  return /^\d+$/.test(value)?now+Number(value)*1000:Date.parse(value)||0;
}
// Only public forecast fields are shared across roles. A single in-flight request also
// covers the interval before a slow schedule generation commits its cache to storage.
const clients=new WeakMap();
function clientFor(get){
  if(!clients.has(get))clients.set(get,{entries:new Map(),pending:new Map(),retryAt:0,starts:[]});
  return clients.get(get);
}
async function update(client,get,url,timezone,now,previous){
  const headers={'User-Agent':agent(),'Accept-Encoding':'gzip, deflate'};
  const modified=previous?.lastModified;
  if(previous?.hourly?.length&&typeof modified==='string'&&Date.parse(modified)<=now)headers['If-Modified-Since']=modified;
  const signal=AbortSignal.timeout(7000);
  let retryAt=0;
  try{
    for(let redirects=0;redirects<=3;redirects++){
      const tick=Date.now();
      client.starts=client.starts.filter(t=>tick-t<1000);
      if(client.starts.length>=20||client.retryAt>now)throw Error('Weather rate limit');
      client.starts.push(tick);
      const res=await get(url,{headers,signal,redirect:'manual'});
      const header=name=>res.headers.get(name);
      retryAt=retryTime(header('Retry-After'),now);
      if(res.status===429&&!retryAt)retryAt=now+HOUR;
      client.retryAt=Math.max(client.retryAt,retryAt);
      if([301,302,303,307,308].includes(res.status)&&!retryAt&&header('Location')){
        await res.body?.cancel();
        const next=new URL(header('Location'),url);
        if(next.origin!==new URL(endpoint).origin)throw Error('Unexpected weather redirect');
        url=next.href;
        continue;
      }
      const reused=res.status===304&&headers['If-Modified-Since'];
      if(!reused&&!res.ok){await res.body?.cancel();throw Error('Forecast unavailable');}
      if(res.status===203)console.warn('MET Norway Locationforecast 2.0 is deprecated');
      const hourly=reused?previous.hourly:parse(await readJson(res),timezone);
      const lastModified=header('Last-Modified')||(reused?modified:null);
      return {mode:'metno',checkedAt:now,fetchedAt:now,hourly,lastModified,revalidated:Boolean(reused),
        expiresAt:Math.max(now+3*HOUR,Date.parse(header('Expires'))||0),retryAt};
    }
  }catch{
    // Do not store transport errors, contact headers, or request URLs in user data.
  }
  return {...previous,mode:'metno',checkedAt:now,retryAt:retryAt>now?retryAt:now+5*60000};
}
async function forecast(coords,cache,now,get=globalThis.fetch){
  const lat=Number(coords.latitude.toFixed(4)),lon=Number(coords.longitude.toFixed(4));
  const key='metno:'+lat+','+lon,client=clientFor(get);
  const saved=cache[key]?.mode==='metno'?cache[key]:undefined;
  const memory=client.entries.get(key);
  const previous=(memory?.checkedAt??-1)>(saved?.checkedAt??-1)?memory:saved;
  if(previous?.expiresAt>now||previous?.retryAt>now||client.retryAt>now||globalThis.__pipiWeather?.isForeground()===false){
    return {previous,entry:previous,hit:true,cacheEntry:previous&&previous!==saved?{key,entry:previous}:null};
  }
  if(!client.pending.has(key)){
    const url=endpoint+'?lat='+lat+'&lon='+lon;
    client.pending.set(key,update(client,get,url,coords.timezone,now,previous)
      .then(entry=>{client.entries.set(key,entry);return entry;})
      .finally(()=>client.pending.delete(key)));
  }
  const entry=await client.pending.get(key);
  return {previous,entry,hit:entry.revalidated,cacheEntry:{key,entry}};
}
module.exports={forecast,description};
