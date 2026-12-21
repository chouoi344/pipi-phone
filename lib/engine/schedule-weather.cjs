// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from astrbot_plugin_life weather.py, revision 43003a9796acbdefeade677ce169fc97a262da44.
'use strict';
const WeatherService=require('./weather-service.cjs');
const Core=require('./schedule-core.cjs');
const Met=require('./metno.cjs'),T=require('./time.cjs');
const cityCoordinates=new Map();
for(const item of require('./china-city-coordinates.json').cities){
  const coordinates={latitude:item.latitude,longitude:item.longitude,city:item.aliases[0],timezone:'Asia/Shanghai',fallbackFrom:''};
  for(const name of [item.name,...item.aliases])cityCoordinates.set(name,coordinates);
  const province=item.province.replace(/(?:(?:壮族|回族|维吾尔)?自治区|省|市)$/u,'');
  for(const name of [item.name,...item.aliases]){
    cityCoordinates.set(item.province+name,coordinates);
    cityCoordinates.set(province+name,coordinates);
  }
}
// City centres only. These additional points are independent of the mainland table.
for(const [city,latitude,longitude,timezone,alias] of [
  ['香港',22.32,114.17,'Asia/Hong_Kong'],['澳门',22.2,113.54,'Asia/Macau'],
  ['台北',25.04,121.56,'Asia/Taipei','臺北'],['高雄',22.63,120.30,'Asia/Taipei'],
  ['东京',35.6762,139.6503,'Asia/Tokyo','tokyo'],['首尔',37.5665,126.978,'Asia/Seoul','seoul'],
  ['伦敦',51.5074,-0.1278,'Europe/London','london'],['纽约',40.7128,-74.006,'America/New_York','new york'],
  ['巴黎',48.8566,2.3522,'Europe/Paris','paris'],['悉尼',-33.8688,151.2093,'Australia/Sydney','sydney'],
  ['新加坡',1.3521,103.8198,'Asia/Singapore','singapore']
]){
  const coordinates={city,latitude,longitude,timezone,fallbackFrom:''};
  cityCoordinates.set(city,coordinates);
  if(alias)cityCoordinates.set(alias,coordinates);
}
const WMO={0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'雾凇',51:'小毛毛雨',53:'毛毛雨',55:'强毛毛雨',56:'冻毛毛雨',57:'强冻毛毛雨',61:'小雨',63:'中雨',65:'大雨',66:'小冻雨',67:'强冻雨',71:'小雪',73:'中雪',75:'大雪',77:'米雪',80:'小阵雨',81:'阵雨',82:'强阵雨',85:'小阵雪',86:'强阵雪',95:'雷雨',96:'雷雨伴小冰雹',99:'雷雨伴大冰雹'};
const SEASON={春:[14,22,20],夏:[25,33,30],秋:[13,21,10],冬:[2,10,10]};
const SOUTH=/广东|广州|深圳|福建|厦门|泉州|浙江|杭州|江苏|南京|上海|湖南|长沙|湖北|武汉|江西|四川|成都|重庆|云南|贵州|广西|海南|港澳台/;
async function requestJson(url){
  const u=new URL(url);
  return require('../providers.cjs').request({baseUrl:u.origin,timeoutSeconds:8},u.pathname+u.search,{method:'GET',anonymous:true,maxBytes:1024*1024,timeoutSeconds:8});
}
function simulated(city,day,now,reason){
  const [tempMin,tempMax,precipProb]=SEASON[Core.seasonForDay(day)];
  return {city,requestedCity:city,fallbackFrom:'',summary:'季节模拟天气',temp:Math.round((tempMin+tempMax)/2),tempMin,tempMax,precipProb,source:'seasonal',day,updatedAt:now,periods:{},hourly:[],stale:false,reason,cacheEntry:null,significantChange:false};
}
function consistentTemperature(data){
  const {source,temp,tempMin:low,tempMax:high}=data;
  if(source!=='seasonal'||![temp,low,high].every(Number.isFinite)||low>high||low< -80||high>65)return data;
  return {...data,temp:Math.max(low,Math.min(high,temp))};
}
function currentSlice(data,localTime,at){
  if(data.source==='seasonal')return consistentTemperature(data);
  if(data.provider==='metno'&&Number.isFinite(at)&&Array.isArray(data.hourly)){
    const localDay=T.dayKey(at,localCoordinates(data.city||'')?.timezone||T.DEFAULT_ZONE);
    if(data.stale&&localDay!==data.day)return simulated(data.city,localDay,at,'');
    const rows=data.hourly.filter(x=>typeof x?.time==='string'&&x.time.startsWith(localDay)&&Number.isFinite(x.temp));
    if(!rows.length)return simulated(data.city,localDay,at,'');
    const row=rows.findLast(x=>x.at<=at)||rows[0];
    return {...data,day:localDay,summary:row.summary,temp:row.temp,precipProb:row.precipProb,observedAt:row.time,
      tempMin:Math.min(...rows.map(x=>x.temp)),tempMax:Math.max(...rows.map(x=>x.temp))};
  }
  const row=Array.isArray(data.hourly)&&data.hourly.find(x=>typeof x?.time==='string'&&x.time.slice(0,13)===localTime.slice(0,13));
  return {...data,...(row?{temp:row.temp,summary:row.summary,precipProb:row.precipProb,observedAt:row.time}: {})};
}
function context(weather){
  weather=weather||{};
  return {city:weather.city||'',requestedCity:weather.requestedCity||weather.city||'',
    observedAt:weather.observedAt||weather.updatedAt||null,source:weather.source||'unavailable',
    stale:Boolean(weather.stale),summary:Core.promptWeather(weather),temp:weather.temp??null,
    tempMin:weather.tempMin??null,tempMax:weather.tempMax??null};
}
function significantChange(old,current,time=''){
  if(!old||old.source==='seasonal'||current.source==='seasonal')return false;
  // Compare forecasts for the same hour, so a normal evening cool-down is not treated as a change.
  const key=String(time).slice(0,13),sameHour=x=>typeof x?.time==='string'&&x.time.slice(0,13)===key;
  const before=Array.isArray(old.hourly)&&old.hourly.find(sameHour),after=current.hourly?.find(sameHour);
  if(before&&after)return before.precipProb<70&&after.precipProb>=70||before.temp-after.temp>=6;
  return old.day===current.day&&Number.isFinite(old.tempMax)&&Number.isFinite(current.tempMax)&&old.tempMax-current.tempMax>=6;
}
function cityVariants(city){
  const name=city.trim().toLowerCase();
  // Never infer a known parent city from a longer, unknown or fictional place.
  return [...new Set([name,name.replace(/(?:特别行政区|市)$/u,'')])];
}
function localCoordinates(city){
  for(const name of cityVariants(city)){const coordinates=cityCoordinates.get(name);if(coordinates)return coordinates;}
  return null;
}
function localClock(now,timezone){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
function periodSummary(hourly,day){
  const periods={};
  for(const [name,start,end] of [['morning',6,12],['afternoon',12,18],['evening',18,24],['night',0,6]]){
    const rows=hourly.filter(x=>x.time.startsWith(day)&&Number(x.time.slice(11,13))>=start&&Number(x.time.slice(11,13))<end);
    if(!rows.length)continue;
    const probs=rows.map(x=>x.precipProb).filter(Number.isFinite);
    periods[name]={summary:rows[0].summary,tempMin:Math.min(...rows.map(x=>x.temp)),tempMax:Math.max(...rows.map(x=>x.temp)),precipProb:probs.length?Math.max(...probs):null};
  }
  return periods;
}
async function metWeather(clean,day,cache,now,options){
  const coords=localCoordinates(clean);
  if(!coords)return simulated(clean,day,now,'');
  const {timezone,city}=coords;
  if(options.currentDay)day=T.dayKey(now,timezone);
  const {entry,previous,hit,cacheEntry}=await Met.forecast(coords,cache,now,options.requestJson);
  const fallback=()=>({...simulated(clean,day,now,''),cacheEntry});
  if(!Array.isArray(entry?.hourly)||!entry.hourly.length||!Number.isFinite(entry.fetchedAt))return fallback();
  const stale=entry.expiresAt<=now;
  if(stale&&T.dayKey(entry.fetchedAt,timezone)!==day)return fallback();
  // A schedule may run past midnight. Keep the next date available to the live chat.
  const tomorrow=T.addDays(day,1);
  const hourly=entry.hourly.filter(x=>typeof x?.time==='string'&&Number.isFinite(x.temp)&&(x.time.startsWith(day)||x.time.startsWith(tomorrow)));
  const rows=hourly.filter(x=>x.time.startsWith(day));
  if(!rows.length)return fallback();
  const slot=options.localTime||localClock(now,timezone);
  const row=options.localTime?rows.find(x=>x.time.slice(0,13)===slot.slice(0,13)):rows.findLast(x=>x.at<=now);
  const current=row||rows[0];
  const data={city,requestedCity:clean,fallbackFrom:'',day,timezone,observedAt:current.time,updatedAt:entry.fetchedAt,
    source:hit||stale?'cache':'metno',provider:'metno',summary:current.summary,temp:current.temp,precipProb:current.precipProb,
    tempMin:Math.min(...rows.map(x=>x.temp)),tempMax:Math.max(...rows.map(x=>x.temp)),periods:periodSummary(hourly,day),hourly,stale};
  return {...data,cacheEntry,significantChange:!hit&&!stale&&significantChange(previous,data,slot)};
}
async function resolveCityWeather(city,day,cache={},personaHint='',options={}){
  const clean=String(city||'').trim(),now=options.now??Date.now(),get=options.requestJson||requestJson;
  if(!clean||options.enabled===false)return simulated(clean,day,now,!clean?'未设置城市':'实时天气已关闭');
  const service=WeatherService.service(get);
  if(service.disabled)return simulated(clean,day,now,service.disabled);
  if(service.mode==='metno')return metWeather(clean,day,cache,now,options);
  const localTime=options.localTime||localClock(now,options.timezone||T.DEFAULT_ZONE);
  const cached=service.cached(cache[clean]),previous=cached?.data;
  if(!options.force&&cached?.day===day&&now-(cached.checkedAt??cached.fetchedAt)<3*3600000)return {...currentSlice(previous,localTime),source:['seasonal','unavailable'].includes(previous.source)?previous.source:'cache',cacheEntry:null,significantChange:false};
  try{
    let coordinates=localCoordinates(clean)||cached?.coordinates,actual=clean,fallbackFrom='';
    if(!coordinates){
      const geo=await service.geocode(clean);
      const valid=geo.results?.filter(x=>Number.isFinite(x.latitude)&&Number.isFinite(x.longitude))||[],preferred=valid.filter(x=>['CN','HK','MO','TW'].includes(String(x.country_code||'').toUpperCase()));
      const result=preferred.find(x=>/[\u3400-\u9fff]/u.test(x.name||''))||preferred[0]||valid[0];
      if(result)coordinates={latitude:result.latitude,longitude:result.longitude,city:result.name||clean,fallbackFrom:''};
      if(!coordinates){actual=SOUTH.test(clean+' '+personaHint)?'广州':'北京';fallbackFrom=clean;coordinates={latitude:actual==='广州'?23.1291:39.9042,longitude:actual==='广州'?113.2644:116.4074,city:actual,fallbackFrom};}
    }
    actual=coordinates.city;fallbackFrom=coordinates.fallbackFrom||'';
    const fc=await service.forecast(coordinates.latitude,coordinates.longitude);
    const daily=fc.daily,h=fc.hourly;
    if(!daily?.time?.length||!h?.time?.length)throw new Error('天气接口没有返回逐时预报');
    const index=daily.time.indexOf(day);
    if(index<0)throw new Error('天气接口缺少目标日');
    const current=fc.current?.time?.startsWith(day)?fc.current:null;
    if(![daily.temperature_2m_min?.[index],daily.temperature_2m_max?.[index]].every(Number.isFinite))throw new Error('天气接口温度无效');
    const hourly=h.time.map((time,i)=>({time,temp:h.temperature_2m?.[i],summary:WMO[h.weather_code?.[i]]||'天气不明',precipProb:h.precipitation_probability?.[i]}));
    if(hourly.some(x=>typeof x.time!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(x.time)||!Number.isFinite(x.temp)||!Number.isFinite(x.precipProb)))throw new Error('天气接口逐时数据无效');
    const periods=periodSummary(hourly,day);
    const slot=options.localTime||current?.time||localTime,data=currentSlice({city:actual,observedAt:current?.time||now,requestedCity:clean,fallbackFrom,summary:WMO[current?.weather_code??daily.weather_code?.[index]]||'天气不明',temp:current?.temperature_2m??null,tempMin:daily.temperature_2m_min[index],tempMax:daily.temperature_2m_max[index],precipProb:daily.precipitation_probability_max?.[index]??null,source:'open-meteo',day,updatedAt:now,periods,hourly,stale:false},slot);
    return {...data,cacheEntry:{key:clean,entry:{day,mode:service.mode,fetchedAt:now,checkedAt:now,coordinates,data}},significantChange:significantChange(previous,data,slot)};
  }catch{
    // Provider errors may include the full URL. Keep them out of history and backups.
    const reason='天气暂时获取失败，稍后重试';
    const data=previous&&cached.day===day&&(!previous.day||previous.day===day)?{...currentSlice(previous,localTime),source:['seasonal','unavailable'].includes(previous.source)?previous.source:'cache',stale:true,reason}:{...simulated(clean,day,now,reason),summary:reason,source:'unavailable',stale:true,temp:null,tempMin:null,tempMax:null,precipProb:null};
    const {cacheEntry:_,significantChange:__,...stored}=data;
    return {...stored,cacheEntry:{key:clean,entry:{...cached,day,mode:service.mode,checkedAt:now,data:stored}},significantChange:false};
  }
}
module.exports={consistentTemperature,context,resolveCityWeather,refresh:resolveCityWeather,significantChange,currentSlice,cityVariants,localCoordinates};
