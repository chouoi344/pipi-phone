// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const WeatherService=require('./weather-service.cjs');
const https=require('node:https');

const SLEEP_MIN_MINUTES=22*60;      // 22:00
const SLEEP_MAX_MINUTES=25*60+30;   // 01:30 (next day)
const WAKE_MIN_MINUTES=6*60+30;     // 06:30
const WAKE_MAX_MINUTES=10*60;       // 10:00
const NIGHT_LOCK_START=2*60;        // 02:00
const NIGHT_LOCK_END=6*60;          // 06:00
const DAY_AWAKE_START=10*60+30;     // 10:30
const DAY_AWAKE_END=21*60+30;       // 21:30
const LIFE_BUDGET=720;
const DEFAULT_SLEEP_PROFILE='follow_persona';
const SLEEP_PROFILES={
  follow_persona:{label:'跟随人设',sleepMin:0,sleepMax:24*60-1,wakeMin:0,wakeMax:24*60-1,enforceCircadian:false},
  day_normal:{label:'正常',sleepMin:SLEEP_MIN_MINUTES,sleepMax:SLEEP_MAX_MINUTES,wakeMin:WAKE_MIN_MINUTES,wakeMax:WAKE_MAX_MINUTES,lockStart:NIGHT_LOCK_START,lockEnd:NIGHT_LOCK_END,awakeStart:DAY_AWAKE_START,awakeEnd:DAY_AWAKE_END,enforceCircadian:true},
  night_owl:{label:'夜猫子',sleepMin:25*60+30,sleepMax:28*60,wakeMin:9*60+30,wakeMax:12*60+30,lockStart:4*60,lockEnd:9*60+30,awakeStart:13*60,awakeEnd:24*60,enforceCircadian:true},
  free:{label:'自由',sleepMin:0,sleepMax:24*60-1,wakeMin:0,wakeMax:24*60-1,enforceCircadian:false}
};

const COLD_INCOMPATIBLE=['短袖','短裙','短裤','凉鞋','吊带','背心','比基尼','露脐','超短'];
const HOT_INCOMPATIBLE=['羽绒','厚毛衣','羊绒大衣','棉袄','皮草','厚棉服','加绒'];
const SPORTS_WORDS=['运动','健身','跑步','瑜伽','锻炼','篮球','足球','网球','羽毛球','游泳','普拉提'];
const MEAL_RE=/[早午晚][饭餐]|(?:早|下午)茶|宵夜|夜宵|便当|吃(?:饭|面|外卖|火锅)/;
const calendarDay=/(?:今[天晚]|[明后]天)|(?:星期|周)[一二三四五六日天]/;
const clockMention=/(?:\d{1,2}|[零两一二三四五六七八九十]+)\s*(?:点|[:：]\d{2})/;
const later=/(?:\d+|[两一二三四五六七八九十]+)\s*(?:天|小时|分钟)后/;
function mentionsTime(text){
  return calendarDay.test(text)||clockMention.test(text)||later.test(text);
}
const DIRECT_CHANGE_RE=/(?:把|将)[^。！？\n]{1,30}(?:改成|改为|改到|调整为|调整到|换成)|(?:修改|调整|改一下)[^。！？\n]{0,16}(?:日程|行程|时间表|安排|计划)|我[^。！？\n]{0,24}(?:推迟到|提前到|改到)/;
const SCHEDULE_TRIGGER_RE=/日程|行程|时间表|安排|计划|今天|明天|后天|今晚|上午|下午|晚上|早上|周[一二三四五六日天]|星期[一二三四五六日天]/;

const ONLINE_CHANNEL='你们通过手机线上交流。双方关系、居住地点、故事中的相处方式和活动按角色设定；未设定时不假定与用户有线下往来。不得将故事情节写成程序已完成的现实操作，不支持实时语音或视频通话。';
// Story settings can include shared homes or meetings. Only reject claims
// that the app itself placed an unsupported call, not ordinary activities.
const FORBIDDEN_RE=/(?:通过|用|在)(?:本应用|这个软件|本软件|屁屁机)(?:里|上)?(?:已(?:经)?|刚刚)?(?:给你打(?:了)?电话|拨通|接通|连麦|开(?:了)?视频|语音通话|视频通话)|(?:本应用|本软件|屁屁机)(?:已(?:经)?|刚刚)(?:拨通|接通|发起)(?:了)?(?:电话|语音|视频|连麦)/;
const negations=['取消','避免','禁止','无法','推掉','拒绝','不','别','没'];
function isDenied(prefix){
  // The caller already separated clauses. Inspect the six characters nearest the action.
  return negations.some(word=>prefix.slice(-6-word.length).includes(word));
}
const OTHER_PERSON_RE=/([爸妈哥姐弟妹])\1|家人|父母|爸妈|老师|邻居|同[事学]|室友|朋友|闺蜜/;

const WMO_ZH={0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'雾凇',51:'小毛毛雨',53:'毛毛雨',55:'毛毛雨',61:'小雨',63:'中雨',65:'大雨',71:'小雪',73:'中雪',75:'大雪',80:'小阵雨',81:'阵雨',82:'强阵雨',95:'雷雨'};
const SEASON_WEATHER={春:{summary:'多云间晴',tempMin:14,tempMax:22,precipProb:20},夏:{summary:'晴热午后偶有阵雨',tempMin:25,tempMax:33,precipProb:30},秋:{summary:'晴朗微凉',tempMin:13,tempMax:21,precipProb:10},冬:{summary:'阴冷晴间多云',tempMin:2,tempMax:10,precipProb:10}};
const SOUTH_REGIONS=['广东','广州','深圳','福建','厦门','泉州','浙江','杭州','江苏','南京','上海','湖南','长沙','湖北','武汉','四川','成都','重庆','云南','广西','海南'];

function clamp(n,lo,hi){return Math.max(lo,Math.min(hi,n));}
function toMinutes(hhmm){
  const m=String(hhmm||'').trim().match(/^([01]?\d|2[0-4]):([0-5]\d)$/);
  if(!m)return null;
  const h=Number(m[1]),min=Number(m[2]);
  if(h===24&&min>0)return null;
  return h*60+min;
}
function fromMinutes(total){
  const clamped=clamp(Math.round(total),0,24*60);
  if(clamped===24*60)return '23:59';
  const h=Math.floor(clamped/60),m=clamped%60;
  return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
}
function formatWrapMinutes(total){
  const norm=((Math.round(total)%1440)+1440)%1440;
  return fromMinutes(norm);
}

function seasonForDay(dayKey){
  const month=Number(String(dayKey||'').split('-')[1])||new Date().getMonth()+1;
  return month>=3&&month<=5?'春':month>=6&&month<=8?'夏':month>=9&&month<=11?'秋':'冬';
}

function isNightSleepText(text){
  return /睡[觉眠]|就寝|[入安熟]睡|^睡到|^继续睡/.test(String(text||''));
}
function isNapText(text){
  return /午[睡休觉]|小[睡憩]|打盹/.test(String(text||''));
}

function extractClockFromRoutineText(text,{forSleep=false,enforceCircadian=true}={}){
  const str=String(text||'');
  const pattern=forSleep
    ?/(?:(?:晚上|夜里|深夜|凌晨)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2}|半)?\s*(?:分)?[^，。；;\n\d]{0,4}(?:睡|入睡|就寝|熄灯))|(?:(?:睡|入睡|就寝)[^，。；;\n]{0,6}?(\d{1,2})\s*[:：点]\s*(\d{1,2}|半)?)/d
    :/(?:(?:早上|上午|中午|下午)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2}|半)?\s*(?:分)?[^，。；;\n\d]{0,4}(?:起|起床|醒))|(?:(?:起|起床|醒)[^，。；;\n]{0,6}?(\d{1,2})\s*[:：点]\s*(\d{1,2}|半)?)/d;
  const m=str.match(pattern);
  if(!m)return null;
  const h=Number(m[1]??m[3]),rawMin=m[2]??m[4];
  if(!Number.isFinite(h)||h<0||h>23)return null;
  const min=rawMin==='半'?30:(Number(rawMin)||0);
  if(min<0||min>59)return null;
  // Nearest time-of-day word in the same clause: 晚上11点 is 23:00, 12点睡 is 24:00; 凌晨/早上/上午 keep their hour.
  const part=[...str.slice(0,(m.indices[1]||m.indices[3])[0]).split(/[，。；;\n]/).pop().matchAll(/晚上|夜里|下午|傍晚|凌晨|早上|上午|中午|深夜/g)].pop()?.[0]||'';
  let total=h*60+min;
  if(['晚上','夜里','深夜','下午','傍晚'].includes(part)&&h>=1&&h<=11&&!(forSleep&&['晚上','夜里'].includes(part)&&h<=5))total+=12*60;
  else if(forSleep&&h===12&&(enforceCircadian&&!['早上','上午','中午'].includes(part)||['晚上','夜里','深夜'].includes(part)))total+=12*60;
  else if(forSleep&&enforceCircadian&&!part&&h>=9&&h<=11)total+=12*60;
  else if(forSleep&&enforceCircadian&&h<=8)total+=24*60;
  return total;
}

function computeRoutine(profile={},options={}){
  const sleepProfile=options.sleepProfile||DEFAULT_SLEEP_PROFILE,config=SLEEP_PROFILES[sleepProfile];
  const isWorkday=options.isWorkday!==false;
  const jitter=clamp(Number(options.jitterMinutes??20)||0,0,45);
  const rand=typeof options.rng==='function'?options.rng:Math.random;
  const rawText=isWorkday?(profile.routineWorkday||''):(profile.routineRestday||profile.routineWorkday||'');
  const defaultWake=sleepProfile==='night_owl'?(isWorkday?10*60+30:11*60+30):(isWorkday?7*60+45:9*60);
  const defaultSleep=sleepProfile==='night_owl'?(isWorkday?26*60+30:27*60):(isWorkday?23*60+30:24*60+15);
  const parsedWake=extractClockFromRoutineText(rawText,{forSleep:false,enforceCircadian:config.enforceCircadian});
  const parsedSleep=extractClockFromRoutineText(rawText,{forSleep:true,enforceCircadian:config.enforceCircadian});
  const jitterWake=(rand()*2-1)*jitter;
  const jitterSleep=(rand()*2-1)*jitter;
  const sleepDebt=clamp(Number(options.sleepDebtMinutes||0)||0,0,45);
  const wakeMin=clamp(Math.round((parsedWake??defaultWake)+jitterWake+sleepDebt),config.wakeMin,config.wakeMax);
  const sleepClock=config.enforceCircadian?(parsedSleep??defaultSleep):(parsedSleep??defaultSleep)%1440;
  const sleepMin=clamp(Math.round(sleepClock+jitterSleep),config.sleepMin,config.sleepMax);
  return {
    sleepProfile,enforceCircadian:config.enforceCircadian,
    wakeMin,
    sleepMin,
    wakeHm:fromMinutes(wakeMin),
    sleepHm:formatWrapMinutes(sleepMin),
    sleepsAfterMidnight:sleepMin>=24*60
  };
}

function containsForbidden(value,extraForbidden=[],sleepProfile=DEFAULT_SLEEP_PROFILE){
  const text=typeof value==='string'?value:JSON.stringify(value||'');
  if(!text.trim())return false;
  for(const clause of text.split(/[。！？!?\n；;，,]+/)){
    const trimmed=clause.trim();
    if(!trimmed)continue;
    const match=FORBIDDEN_RE.exec(trimmed);
    if(match){
      const prefix=trimmed.slice(0,match.index);
      if(isDenied(prefix))continue;
      if(OTHER_PERSON_RE.test(prefix)&&!/你|主人/.test(trimmed))continue;
      return true;
    }
    for(const term of extraForbidden){
      const t=String(term||'').trim();
      if(t&&trimmed.includes(t)&&!isDenied(trimmed.slice(0,trimmed.indexOf(t))))return true;
    }
  }
  return false;
}

function sanitizeForbiddenText(text,replacement='独自在家安排自己的事',sleepProfile=DEFAULT_SLEEP_PROFILE){
  const lines=String(text||'').split(/(?<=[。！？!?\n])/).filter(Boolean);
  const kept=lines.filter(part=>!containsForbidden(part,[],sleepProfile));
  return kept.join('').trim()||replacement;
}

function repairSlots(rawSlots,roleName='TA',{routine=null,dayMood=routine?.dayMood??'平静',sleepProfile=routine?.sleepProfile||DEFAULT_SLEEP_PROFILE,enforceCircadian=SLEEP_PROFILES[sleepProfile].enforceCircadian,preserveSingleFullDay=false}={}){
  const config=SLEEP_PROFILES[sleepProfile];
  const list=Array.isArray(rawSlots)?rawSlots:[];
  const valid=[];
  for(const item of list){
    if(!item||typeof item!=='object')continue;
    let sMin=toMinutes(item.start),eMin=toMinutes(item.end);
    const rawAct=String(item.activity||'').trim().slice(0,200);
    if(sMin===null||eMin===null||!rawAct)continue;
    if(eMin===0&&sMin>0)eMin=24*60;
    if(eMin===24*60-1)eMin=24*60;
    if(eMin<=sMin){
      if(eMin===sMin)continue;
      valid.push({sMin,eMin:24*60,item});
      if(eMin>0)valid.push({sMin:0,eMin,item});
      continue;
    }
    valid.push({sMin,eMin,item});
  }

  if(!valid.length){
    if(sleepProfile===DEFAULT_SLEEP_PROFILE)return [{start:'00:00',end:'23:59',activity:'未安排',scene:'',phone:'free',restType:'none',outfitType:'home',mood:dayMood}];
    const wMin=routine?.wakeMin??8*60,slMin=Math.min(23*60+45,routine?.sleepMin??23*60+30);
    return [
      {start:'00:00',end:fromMinutes(wMin),activity:'夜间熟睡',scene:'卧室床上',phone:'offline',restType:'night_sleep',outfitType:'sleepwear',mood:'熟睡'},
      {start:fromMinutes(wMin),end:'12:00',activity:`${roleName}上午日常忙碌`,scene:'家中或工作室',phone:'glance',restType:'none',outfitType:'outdoor',mood:'专注'},
      {start:'12:00',end:'18:00',activity:'午后继续日常安排与休息',scene:'工作室或常去的街区',phone:'free',restType:'none',outfitType:'outdoor',mood:'惬意'},
      {start:'18:00',end:fromMinutes(slMin),activity:'晚间在家放松刷手机',scene:'客厅沙发',phone:'free',restType:'none',outfitType:'home',mood:'放松'},
      {start:fromMinutes(slMin),end:'23:59',activity:'准备入睡',scene:'卧室床上',phone:'offline',restType:'night_sleep',outfitType:'sleepwear',mood:'困倦'}
    ];
  }

  if(sleepProfile!==DEFAULT_SLEEP_PROFILE&&preserveSingleFullDay&&valid.length===1&&valid[0].sMin===0&&valid[0].eMin>=23*60+58){
    const raw=valid[0].item;
    const act=containsForbidden(raw.activity,[],sleepProfile)?'在街角安静处理手头的事':String(raw.activity).trim();
    const scene=containsForbidden(raw.scene||raw.location,[],sleepProfile)?'常去的街角':String(raw.scene||raw.location||'日常空间').trim();
    return [{start:'00:00',end:'23:59',activity:act,scene,phone:raw.phone||'free',restType:'none',outfitType:raw.outfitType||'outdoor',mood:String(String(raw.mood||'').trim()||dayMood).slice(0,40)}];
  }

  const normalized=valid.map(({sMin,eMin,item})=>{
    let act=String(item.activity||'').trim();
    let scene=String(item.scene||item.location||'').trim();
    if(containsForbidden(act,[],sleepProfile))act='在家处理自己的事';
    if(containsForbidden(scene,[],sleepProfile))scene='家中';
    let restType=['night_sleep','nap','none'].includes(item.restType||item.rest_type)?(item.restType||item.rest_type):'none';
    if(restType==='none'&&(sleepProfile!==DEFAULT_SLEEP_PROFILE||!(item.restType||item.rest_type))){
      if(isNightSleepText(act))restType='night_sleep';
      else if(isNapText(act))restType='nap';
    }
    let phone=['free','glance','offline'].includes(item.phone)?item.phone:'free';
    let outfitType=['outdoor','home','sleepwear','sports'].includes(item.outfitType||item.outfit_type)?(item.outfitType||item.outfit_type):(restType==='night_sleep'?'sleepwear':'home');
    if(restType!=='none')phone='offline';
    return {sMin,eMin,activity:act.slice(0,200),scene:scene.slice(0,200),phone,restType,outfitType,mood:(String(item.mood||'').trim()||dayMood).slice(0,40),outfitId:item.outfitId};
  }).sort((a,b)=>a.sMin-b.sMin||a.eMin-b.eMin);

  // Enforce normal human sleep-wake guardrails on 24h segments
  let guarded=[];
  for(const slot of normalized.flatMap(s=>sleepProfile!==DEFAULT_SLEEP_PROFILE&&s.restType==='nap'&&s.eMin-s.sMin>45?[{...s,eMin:s.sMin+45},{...s,sMin:s.sMin+45,activity:'结束小憩，继续日常安排',restType:'none',phone:'free'}]:[s])){
    if(!enforceCircadian){guarded.push(slot);continue;}
    let {sMin,eMin,activity,scene,phone,restType,outfitType,mood}=slot;
    // Keep long sleep outside the selected profile’s daytime activity window
    if(restType==='night_sleep'&&sMin<config.awakeEnd&&eMin>config.awakeStart){
      if(eMin-sMin<=60&&sMin>=12*60&&eMin<=15*60){
        restType='nap';outfitType='home';
        if(isNightSleepText(activity))activity='午后小憩休息';
      }else{
        restType='none';phone='free';outfitType='home';
        activity='在家放松或处理手头小事';
      }
    }
    // Split across the selected profile’s mandatory sleep window
    if(sMin<config.lockEnd&&eMin>config.lockStart){
      if(sMin<config.lockStart){
        guarded.push({sMin,eMin:config.lockStart,activity,scene,phone,restType,outfitType,mood,outfitId:slot.outfitId});
      }
      guarded.push({sMin:Math.max(sMin,config.lockStart),eMin:Math.min(eMin,config.lockEnd),activity:'夜间熟睡',scene:'卧室床上',phone:'offline',restType:'night_sleep',outfitType:'sleepwear',mood:'熟睡'});
      if(eMin>config.lockEnd){
        guarded.push({sMin:config.lockEnd,eMin,activity,scene,phone,restType,outfitType,mood,outfitId:slot.outfitId});
      }
    }else{
      guarded.push({sMin,eMin,activity,scene,phone,restType,outfitType,mood,outfitId:slot.outfitId});
    }
  }

  // Ensure continuous non-overlapping 00:00..24:00 coverage
  guarded.sort((a,b)=>a.sMin-b.sMin);
  const continuous=[];
  let cursor=0;
  for(const seg of guarded){
    const start=Math.max(cursor,seg.sMin),end=seg.eMin;
    if(end<=start)continue;
    if(start>cursor){
      const fillSleep=enforceCircadian&&(cursor<config.lockEnd&&start<=config.lockEnd||sleepProfile==='day_normal'&&cursor>=23*60);
      continuous.push({
        sMin:cursor,eMin:start,
        activity:fillSleep?'夜间休息':'未安排',
        scene:fillSleep?'卧室':'',
        phone:fillSleep?'offline':'free',
        restType:fillSleep?'night_sleep':'none',
        outfitType:fillSleep?'sleepwear':'home',
        mood:dayMood
      });
    }
    continuous.push({...seg,sMin:start,eMin:end});
    cursor=end;
  }
  if(cursor<24*60){
    const nightTail=enforceCircadian&&sleepProfile==='day_normal'&&cursor>=21*60+30;
    continuous.push({
      sMin:cursor,eMin:24*60,
      activity:nightTail?'夜间入睡休息':'未安排',
      scene:nightTail?'卧室床上':'',
      phone:nightTail?'offline':'free',
      restType:nightTail?'night_sleep':'none',
      outfitType:nightTail?'sleepwear':'home',
      mood:dayMood
    });
  }

  // Merge adjacent identical slots without dropping distinct scene, phone status or mood
  const merged=[];
  for(const seg of continuous){
    const prev=merged.at(-1);
    if(!routine?.preserveBoundaries&&prev&&prev.activity===seg.activity&&prev.scene===seg.scene&&prev.phone===seg.phone&&prev.restType===seg.restType&&prev.outfitType===seg.outfitType&&prev.outfitId===seg.outfitId&&prev.mood===seg.mood&&prev.eMin===seg.sMin){
      prev.eMin=seg.eMin;
    }else merged.push(seg);
  }
  return merged.map(seg=>({
    start:fromMinutes(seg.sMin),
    end:seg.eMin>=24*60?'23:59':fromMinutes(seg.eMin),
    activity:seg.activity,
    scene:seg.scene,
    phone:seg.phone,
    restType:seg.restType,
    outfitType:seg.outfitType,
    ...(seg.outfitId?{outfitId:seg.outfitId}:{}),mood:seg.mood
  }));
}

function temperatureSafe(description,weather){
  const text=String(description||'');
  const low=weather?.tempMin,high=weather?.tempMax;
  if(typeof low==='number'&&low<10&&COLD_INCOMPATIBLE.some(t=>text.includes(t)))return false;
  if(typeof high==='number'&&high>=30&&HOT_INCOMPATIBLE.some(t=>text.includes(t)))return false;
  return true;
}

function selectWardrobeOutfits(wardrobe=[],weather={},recentIds=new Set(),dayKey='',rng=Math.random){
  const season=seasonForDay(dayKey);
  const result={};
  for(const [kind,label]of [['outdoor','外出'],['home','居家'],['sleepwear','睡衣'],['sports','运动']]){
    const eligible=(wardrobe||[]).filter(item=>item&&item.category===label&&item.description?.trim()&&temperatureSafe(item.description,weather));
    const seasonal=eligible.filter(item=>!Array.isArray(item.seasons)||!item.seasons.length||item.seasons.includes(season));
    const fresh=seasonal.filter(item=>!recentIds.has(item.id));
    const pool=fresh.length?fresh:(seasonal.length?seasonal:eligible);
    if(pool.length){
      const picked=pool[Math.floor(rng()*pool.length)%pool.length];
      result[kind]={id:picked.id,description:picked.description,category:label,image:picked.image||'',temporary:false};
    }else if(kind!=='sports'){
      result[kind]={id:'',description:'',category:label,image:'',temporary:true};
    }
  }
  return result;
}

function weatherHttpsGet(urlStr){
  return new Promise((resolve,reject)=>{
    const req=https.get(urlStr,{timeout:8000,headers:{'User-Agent':'PipiPhone/1.0'}},res=>{
      if(res.statusCode<200||res.statusCode>=300){res.resume();return reject(new Error(`Weather HTTP ${res.statusCode}`));}
      const chunks=[];
      let totalSize=0;
      const MAX_SIZE=1*1024*1024;// 1MB limit
      res.on('data',c=>{
        totalSize+=c.length;
        if(totalSize>MAX_SIZE){res.destroy();reject(new Error('Weather response too large'));}
        else chunks.push(c);
      });
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(e){reject(e);}});
    });
    req.on('timeout',()=>{req.destroy();reject(new Error('Weather timeout'));});
    req.on('error',reject);
  });
}

async function resolveCityWeather(city,dayKey,cache={},personaHint=''){
  const cleanCity=String(city||'').trim();
  const season=seasonForDay(dayKey);
  const fallbackSeasonal=SEASON_WEATHER[season]||SEASON_WEATHER['春'];
  if(!cleanCity){
    return {city:'',...fallbackSeasonal,source:'seasonal'};
  }
  const service=WeatherService.service(weatherHttpsGet);
  if(service.disabled)return {city:cleanCity,...fallbackSeasonal,source:'seasonal'};
  if(service.mode==='metno'){
    // Lazy import: schedule-weather shares the season and prompt helpers in this module.
    const {cacheEntry,significantChange,...data}=await require('./schedule-weather.cjs').resolveCityWeather(cleanCity,dayKey,cache,personaHint);
    if(cacheEntry)cache[cacheEntry.key]=cacheEntry.entry;
    return data;
  }
  const cached=service.cached(cache[cleanCity]);
  if(cached&&cached.day===dayKey&&Date.now()-cached.fetchedAt<3*3600000){
    return cached.data;
  }
  if(process.env.ALLOW_PRIVATE_PROVIDERS==='1'){
    return {city:cleanCity,...fallbackSeasonal,source:'seasonal'};
  }
  try{
    const geo=await service.geocode(cleanCity);
    const valid=geo?.results?.filter(x=>Number.isFinite(x.latitude)&&Number.isFinite(x.longitude))||[],preferred=valid.filter(x=>['CN','HK','MO','TW'].includes(String(x.country_code||'').toUpperCase()));
    const match=preferred.find(x=>/[\u3400-\u9fff]/u.test(x.name||''))||preferred[0]||valid[0];
    let targetCity=cleanCity,lat=match?.latitude,lon=match?.longitude;
    if(!Number.isFinite(lat)||!Number.isFinite(lon)){
      const south=SOUTH_REGIONS.some(w=>cleanCity.includes(w)||personaHint.includes(w));
      targetCity=south?'广州':'北京';
      const fallbackGeo=await service.geocode(targetCity,1);
      const fb=fallbackGeo?.results?.[0];
      if(!fb)return {city:cleanCity,...fallbackSeasonal,source:'seasonal'};
      lat=fb.latitude;lon=fb.longitude;
    }
    const fc=await service.forecast(lat,lon,false);
    const daily=fc?.daily||{};
    const index=daily.time?.indexOf(dayKey)??-1;
    if(index<0)throw new Error('天气接口缺少目标日');
    const current=fc.current?.time?.startsWith(dayKey)?fc.current:null;
    const data={
      day:dayKey,observedAt:current?.time||Date.now(),stale:false,
      city:targetCity,
      summary:WMO_ZH[current?.weather_code??daily.weather_code?.[index]]||'多云',
      temp:Number.isFinite(current?.temperature_2m)?Math.round(current.temperature_2m):null,
      tempMin:Number.isFinite(daily.temperature_2m_min?.[index])?Math.round(daily.temperature_2m_min[index]):fallbackSeasonal.tempMin,
      tempMax:Number.isFinite(daily.temperature_2m_max?.[index])?Math.round(daily.temperature_2m_max[index]):fallbackSeasonal.tempMax,
      precipProb:Number.isFinite(daily.precipitation_probability_max?.[index])?Math.round(daily.precipitation_probability_max[index]):0,
      source:'open-meteo'
    };
    cache[cleanCity]={day:dayKey,mode:service.mode,fetchedAt:Date.now(),data};
    return data;
  }catch{
    return cached?.day===dayKey&&cached.data?{...cached.data,stale:true}:{city:cleanCity,...fallbackSeasonal,source:'seasonal',stale:true};
  }
}

function unexplained(p){return p.status==='missed'&&!String(p.note||'').startsWith('已解释：');}
function cancelled(text){return /取消|不去了|不去.{1,10}了|不(?:用|要|想|再)?(?:散步|见面|出门|赴约|看展|跑步)|别去了?|改天吧|算了吧?|作废|先不约|推掉/.test(text);}
// This is only a gate for the background judge. It never edits the actual
// conversation or tells the character how to answer.
const reported=/听说|据说|(?:同事|朋友|同学|室友|老板|别人|对方|[他她]们?)(?:跟我|和我|刚才|之前)?(?:说|问|告诉我|提到|打算|准备|要|明[天晚]|今晚|下周)/;
const past=/(?:去年|上个?月|上周|上星期|昨天|昨晚|前天|之前|以前|当时|那天|上次)/;
const planned=/(?:明[早天晚]|后天|今[早晚夜]|下(?:个?月|周|星期)|(?:这|本|下)?周末|星期[一二三四五六日天]|周[一二三四五六日天]|接下来|待会|一会儿?|马上|今后|从今天起)/;
const event=/(?:出差|住院|休养|养病|度假|旅行|培训|请假|加班|休假|搬家|考试|面试|手术|复诊|看病|看医生|约了医生|开会)/;
const invitation=/(?:一起|陪我|陪你|咱们|我们出去|我们去|要不要去|约你|去不去|等你来|来找我).{0,18}(?:走走|散散?步|看|玩|吃|喝|逛|运动|跑步|露营|见|去|吧|吗)|(?:散步|看展|见面|吃饭|跑步|看电影|逛街|露营)(?:吧|吗|好不好|怎么样|去不去)/;
function changeClause(text,context){
  if(!text||reported.test(text)||/取消(?:订单|关注|收藏|点赞|订阅|提醒|发送|置顶)/.test(text))return false;
  if(/提醒我/.test(text)&&!/(?:换|改穿|到家告诉我|下班跟我说|到了发消息|一起|去.{1,10}(?:吧|好不好|怎么样)|约好|说好|取消|改期|推迟)/.test(text))return false;
  if(past.test(text)&&!planned.test(text.replace(past,''))&&!/(?:取消|改到|改期|推迟|延后|提前到)/.test(text))return false;
  if(cancelled(text)&&(!/算了/.test(text)||context||/约|安排|计划|去|散步/.test(text)))return true;
  if(context&&/^(?:那|还是)?(?:今[天晚]|明[天早晚]|后天)?(?:我们|咱们|你)?(?:就|先)?(?:不见了|别来了?|不用来了?|不用来接我了?)(?:吧|啊|啦)?$/.test(text))return true;
  if(/(?:改到|推迟|提前|改约|改期|挪到|延后).{0,8}(?:天|点|晚|周|午|时|分钟)|(?:改期|改约)(?:吧|了)?$|改天吧/.test(text))return true;
  if(DIRECT_CHANGE_RE.test(text)&&SCHEDULE_TRIGGER_RE.test(text))return true;
  if(/约好|说好|答应|记得/.test(text)&&(mentionsTime(text)||planned.test(text)))return true;
  if(/(?:到家|到了|下班|回家|醒了|睡前|出门)(?:后)?(?:记得)?(?:告诉我|跟我说|发消息|叫我|说一声)/.test(text))return true;
  if(invitation.test(text)||/(?:^|咱俩|我们|明[天晚]|今[天晚]|(?:这|本|下)?周末|一起)去.{1,10}(?:吧|好不好|怎么样)$/.test(text))return true;
  if(/(?:换上|换成|改穿|穿上|你换|换件|换条|换身|换双|加件|戴顶|换回|脱掉|你穿(?!的)(?=.{1,24}(?:吧|好吗|就行|试试)$)).{0,30}(?:衣|衫|裤|装|裙|鞋|帽|服|那件|外套|套装)/.test(text))return true;
  if(context&&/到[了啦]?楼下|我到了|到门口了|出发了|等你呢|我在门口|快下来|我刚到家/.test(text))return true;
  if(/(?:吗|么|没|如何|怎么样|几点|什么时候)[呀呢啊]?$/.test(text))return false;
  if(/(?:现在要|我要|准备|打算|马上|一会儿?|临时决定|改为)(?:去)?(?:下班|起床|睡觉|出门|开会|回家)/.test(text))return true;
  return event.test(text)&&(planned.test(text)||clockMention.test(text)||later.test(text)||
    /要|需要|临时|突然|准备|打算|计划|安排|改为|得去|刚接到|正在|连续|[一二三四五六七八九十两\d]+天/.test(text));
}
function hasChangeTrigger(userText,replyText,context=false){
  return [userText,replyText].some(value=>String(value||'')
    .replace(/“[^”\n]*”|「[^」\n]*」|"[^"\n]*"/g,' ')
    .replace(/(约好|说好|答应)(了?)[，,]\s*/g,'$1$2')
    .split(/[。！？!?；;，,\n]/).some(part=>changeClause(part.trim(),context)));
}

// A time and a rendezvous may be in separate bubbles. Consider the complete
// exchange, never a greeting, quoted proposal or just the first reply bubble.
// The existing background judge still decides whether to record anything.
const meetingTime=/(?:^|[^\d])(?:[01]?\d|2[0-3]|[一二两三四五六七八九十]{1,3})(?:点(?:半|一刻|三刻|[零一二两三四五六七八九十\d]{1,3}分?)?|[:：][0-5]\d)/;
const meetAction=/(?:在.{1,20}|.{0,18}(?:门口|门外|门前|[东西南北]门|入口|出口|站|路口|广场|公园|楼下|楼上|学校|公司|餐厅|书店|咖啡馆|家)|老地方)(?:碰头|碰面|见面?|会合|集合)|(?:来|去)?(?:接我|接你|找你|找我)|(?:来我|去你)家/;
const meetingTail=new RegExp('^(?:咱们|我俩|我们|咱俩|你|我)?(?:就|别忘了?)?(?:'+meetAction.source+')(?:吧|哦|呀|啊|啦|好吗|好不好|可以吗)?[。！？!?~～]*$');
const agrees=/(?:^|[，,。！!、\s])(?:好[的呀啊哇啦嘞哦噢嘛]?|行[啊呀吧]?|可以[啊呀]?|没问题|没问题的|没问题啊|就这么定了?|不见不散|一言为定|到时候见|到时见|我?等你[呀哦啊]?|我去接你)(?=$|[，,。！!、~～\s])/;
function acceptsMeeting(replyText){
  const reply=replyText.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g,' ');
  return agrees.test(reply)&&!/(?:没空|没法|不行|不去|不来|不了|不能|不想|不一定|不方便|不确定|没答应|算了|改天|下次吧|再看|再说|到时再|有事|有空再|如果|可能|但是|取消|[?？])/.test(reply);
}
function confirmedMeeting(userText,replyText,{includeInvitations=false}={}){
  if(!userText||!replyText||!clockMention.test(userText)||!acceptsMeeting(replyText))return false;
  const text=userText.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g,' ').replace(/[\s，,]/g,'').replace(/不见不散[。！!~～]*$/,'');
  if(reported.test(text)||past.test(text)||/(?:如果|假如|假设|要是|比如|举例|提醒我|不用|不要|别来|不能|没法|不去|不见|不在|取消)/.test(text))return false;
  if(/[他她]|同事|同学|朋友|别人|说|转告|约我|约了(?!你|我)/.test(text))return false;
  if(/[跟和与](?!我|你).{1,10}(?:在|明[天早晚]|今天|今晚|后天|约好)/.test(text))return false;
  const time=meetingTime.exec(text);
  if(!time)return false;
  const tail=text.slice(time.index+time[0].length);
  return meetingTail.test(tail)||(includeInvitations&&invitation.test(text));
}

function resolveSlotOutfit(slot,outfits={},fallbackOutfit=''){
  if(!slot)return {type:'home',text:fallbackOutfit||'',image:''};
  if(slot.outfitSnapshot)return {type:slot.outfitSnapshot.type||slot.outfitType||'home',text:slot.outfitSnapshot.description||slot.outfitSnapshot.text||'',image:slot.outfitSnapshot.image||''};
  const isSport=SPORTS_WORDS.some(w=>String(slot.activity||'').includes(w));
  if(isSport&&outfits.sports?.description){
    return {type:'sports',text:outfits.sports.description,image:outfits.sports.image||''};
  }
  const kind=slot.restType==='night_sleep'?'sleepwear':(slot.outfitType||'home');
  const picked=outfits[kind];
  if(picked?.description)return {type:kind,text:picked.description,image:picked.image||''};
  return {type:kind,text:outfits.outdoor?.description||fallbackOutfit||'',image:outfits.outdoor?.image||''};
}

function promptWeather(weather){
  // Keep stored labels for the UI; prompts get no failure text and a natural seasonal summary.
  if(!weather?.summary||weather.source==='unavailable')return '';
  // Generic seasonal or real-world weather is only a hint for characters living in the real world; fictional worlds get none.
  if(weather.source==='seasonal'&&!weather.aiSimulated)return '';
  return weather.summary;
}

function buildLifeInjection({nowHm,nowLabel,dayKey,weather,currentSlot,nextSlots,outfits,fallbackOutfit,daySummary,promises=[],recentChanges=[],wake='',sleepProfile=DEFAULT_SLEEP_PROFILE}){
  const essential=['【你此刻的状态（你自己的生活背景，非用户状态，勿生硬报日程）】'];
  const weatherText=promptWeather(weather);
  if(weatherText){
    const tempPart=weather.temp!==undefined&&weather.temp!==null?`${weather.temp}℃`:`${weather.tempMin??''}~${weather.tempMax??''}℃`;
    const source=weather.stale?'上次预报（可能已变）':'天气';
    const hint=!weather.stale&&['metno','open-meteo','cache'].includes(weather.source)?'（若提及天气，按此刻预报，不把日程里的推测当成实况）':'';
    essential.push(`${source}：${weather.city?weather.city+' ':''}${weatherText} ${tempPart}${hint}（${weather.source||'未知来源'}，${weather.observedAt||weather.updatedAt||'时间未知'}）`);
  }
  const phone=currentSlot?.restType&&currentSlot.restType!=='none'?'offline':(currentSlot?.phone||'free');
  if(currentSlot){
    essential.push(`正在做：${currentSlot.start}—${currentSlot.end} ${currentSlot.scene?currentSlot.scene+' ':''}${currentSlot.activity}${currentSlot.mood?'；心情：'+currentSlot.mood:''}`);
    if(wake)essential.push(wake);
    else if(phone!=='free')essential.push('眼下不太方便一直看手机。');
  }
  const details=[];
  const activeOutfit=resolveSlotOutfit(currentSlot,outfits,fallbackOutfit);
  if(activeOutfit.text)details.push(`当前穿着：${activeOutfit.text.slice(0,90)}`);
  if(nextSlots?.length){
    details.push('接下来：'+nextSlots.slice(0,2).map(s=>`${s.start} ${s.activity.slice(0,22)}`).join('；'));
  }
  if(daySummary)details.push(`今日概况：${daySummary.slice(0,45)}`);

  const lines=[...essential];
  const fits=line=>lines.join('\n').length+line.length+1<=LIFE_BUDGET;
  const missed=promises.filter(unexplained),pending=promises.filter(p=>p.status==='pending');
  for(const p of missed){
    const line=`和对方的约定（已失约，还没向对方说明）：${p.content.slice(0,60)}${p.note?'；原因：'+p.note.slice(0,40):''}`;
    if(fits(line))lines.push(line);
  }
  for(const p of pending){
    const line=`待履行的约定：${p.content.slice(0,60)}${p.dueHm?'（约 '+p.dueHm+'）':''}`;
    if(fits(line))lines.push(line);
  }
  for(const d of details)if(fits(d))lines.push(d);
  for(const ch of (recentChanges||[]).slice(-2)){
    const line=`刚发生的变化：${String(ch.description||'').slice(0,50)}`;
    if(fits(line))lines.push(line);
  }
  return `<character_life>\n${lines.join('\n')}\n</character_life>`;
}

function buildOnlineRules(phoneDesc='正常线上聊天',withLife=false,sleepProfile=DEFAULT_SLEEP_PROFILE){
  const rules=[
    ONLINE_CHANNEL,
    '怎么说话由人设决定，文字怎么打完全按人设。',
    `手机状态「${phoneDesc}」。你已经读到这条消息，是否回复、写几句由你按性格决定。`
  ];
  if(withLife){
    rules.push('character_life 记录的是你当下的处境。地点、行动、衣着和情绪都属于你，不要安到用户身上。按角色设定决定如何提及。');
  }
  return ['<life_rules>',...rules.map(text=>'- '+text),'</life_rules>'].join('\n');
}

module.exports={
  DEFAULT_SLEEP_PROFILE,SLEEP_PROFILES,
  SPORTS_WORDS,MEAL_RE,FORBIDDEN_RE,ONLINE_CHANNEL,
  seasonForDay,toMinutes,fromMinutes,computeRoutine,containsForbidden,sanitizeForbiddenText,
  repairSlots,temperatureSafe,selectWardrobeOutfits,resolveCityWeather,hasChangeTrigger,acceptsMeeting,confirmedMeeting,unexplained,cancelled,
  resolveSlotOutfit,buildLifeInjection,buildOnlineRules,promptWeather
};
