// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// The phone exposes ten ordered ratios. Store each portrait/landscape
// pair once, including the pixel-aligned 3:2 and wide-screen variants.
const SIZES_1K={},SIZES_2K={},SIZES_4K={};
function register(ratio,w,h,x,y){
  SIZES_1K[ratio]=Math.floor(w/32)*16+'x'+Math.floor(h/32)*16;
  SIZES_2K[ratio]=w+'x'+h;
  SIZES_4K[ratio]=x+'x'+y;
}
for(const [a,b,w,h,x,y] of [
  [1,1,2048,2048,2880,2880],
  [16,9,2048,1152,3840,2160],
  [5,4,2080,1664,3200,2560],
  [4,3,2048,1536,3264,2448],
  [3,2,2064,1376,3504,2336],
  [21,9,2016,864,3808,1632]
]){
  register(a+':'+b,w,h,x,y);
  if(a!==b&&a!==21)register(b+':'+a,h,w,y,x);
}
const TIERS={'1K':SIZES_1K,'2K':SIZES_2K,'4K':SIZES_4K};
const DEFAULT_RATIO='3:4';
const DEFAULT_TIER='2K';
function nativeImageSize(model,size){
  if(!/(?:^|\/)(?:gpt-image-|chatgpt-image-)/i.test(model))return size;
  const [width,height]=String(size||SIZES_2K[DEFAULT_RATIO]).split('x').map(Number);
  return width>height?'1536x1024':height>width?'1024x1536':'1024x1024';
}

// The image model sees this text but not the persona, so refer only to what the shot describes.
const SELFIE_STYLE='自然记录感的生活画面。沿用现场光源和环境色，保留真实的皮肤与材质纹理，构图随动作变化。年代、器物和拍摄方式以本张描述的人物与场景为准。';
const PHONE_SELFIE_STYLE='日常手机自拍。沿用现场光源和环境色，皮肤留有真实纹理，构图随动作变化，像发给朋友的生活照。';
const PREVIOUS_SELFIE_STYLE='像聊天时临时拿起手机随手拍一张。用现场已有的光线，保留自然的皮肤纹理。距离、构图和表情跟着当时的场景走。默认避免棚拍打光、美颜磨皮、人像精修和电影感调色。';
const LEGACY_SELFIE_STYLE='手机前置随手拍质感，自然光影，真实生活气息，细节清晰';
const isDefaultStyle=value=>[LEGACY_SELFIE_STYLE,PREVIOUS_SELFIE_STYLE,PHONE_SELFIE_STYLE,SELFIE_STYLE].includes(value);
const STYLE_AXES=[
  /棚拍|棚灯|打光|灯光|布光|光影|柔光|硬光|自然光|现场光|逆光|侧光|闪光灯|影楼|摄影棚|studio|lighting/iu,
  /美颜|磨皮|精修|修饰|皮肤纹理|毛孔|retouch/iu,
  /电影感|电影级|电影式|调色|色调|滤镜|黑白|彩色|冷色|暖色|cinematic|monochrome/iu,
  /画风|风格|质感|水彩|油画|水墨|国画|版画|工笔|素描|插画|漫画|动漫|卡通|二次元|像素风|胶片|复古|赛博朋克|写实|超现实|海报|大片|写真|[23]D|anime|illustration|watercolor|style/iu
];
const NO_CANDID=/(?:不要|不用|不要用|拒绝|避免|别|不想要|不许)(?:再|拍成|用)?(?:像)?(?:手机|前置|随手拍|随拍|抓拍)/u;
// Chat turns can include unrelated text and voice transcripts. Only emit
// vocabulary from the visual controls, never a matching sentence or its tail.
const STYLE_CUE=new RegExp('(?:保留|自然|轻微|强烈)?(?:'+STYLE_AXES.map(axis=>axis.source).join('|')+')','giu');
function photoDirections(text){
  // Ignore a narrative about e.g. a black-and-white film, or a timestamp
  // in another message. A short, standalone visual instruction is valid.
  return String(text||'').split(/[。！？!?\n]/u).filter(line=>
    /拍|照片|发张|来张|第[一二三四1-4]张|画[一张个幅]|构图|镜头|画幅|合影|入镜|出镜|自拍|改图|比例|横图|竖图|方图/u.test(line)||
    /^(?:请|我想|想|要|用|换成|改成|不要|别|不用|禁用|禁止|避免|使用|来点|这次|就|按|给我|只要|再|还是|保留|[，,、\s]|\d{1,2}[:：比]\d{1,2}|的|吧|和|点|风|效果)*$/u.test(line.replace(STYLE_CUE,''))||
    NO_SMILE.test(line)||NO_TEETH.test(line)
  ).join('\n');
}
// Keep a directive with its object. Adjacent terms on the same axis form
// one phrase (黑白滤镜), but the next axis starts afresh (保留毛孔).
const STYLE_PREFIX=/(?:(?:尤其|请)?(避免|不要|禁用|禁止|拒绝|没有|不用|不想要?|不希望|不需要|不许|不准|去掉|不像|不是|(?<![特区分识告])别|勿|无|非|不)(?:再)?[ \t]*)?(?:(?:使用|采用|加入|添加|套用|开启|用|加|套|开|做|有|过度|刻意|明显)[ \t]*)?(?:任何)?$/u;
const SETTING_CUE=new RegExp(STYLE_CUE.source+'|手机随手拍|手机|前置|随手拍|随拍|抓拍','giu');
function stylePhrases(text,pattern=STYLE_CUE){
  const phrases=[];
  for(const match of text.matchAll(pattern)){
    const cue=match[0],axis=STYLE_AXES.findIndex(re=>re.test(cue));
    const prev=phrases.at(-1),end=match.index+cue.length;
    const gap=text.slice(prev?.end??0,match.index);
    if(prev?.axis===axis&&!cue.startsWith('保留')&&/^[ \t]*的?[ \t]*$/u.test(gap)){
      prev.end=end;
      prev.cues.push(cue);
      continue;
    }
    const [prefix,negative]=STYLE_PREFIX.exec(gap);
    const start=match.index-prefix.length;
    const join=prev&&/^[ \t]*(?:、|和|与|或|以及)[ \t]*$/u.test(text.slice(prev.end,start));
    const inherited=join&&!negative&&!prefix.trim()&&prev.negative;
    phrases.push({start,end,cues:[cue],axis,join,negative:negative||inherited,inherited});
  }
  return phrases;
}
function privateStyle(text){
  const cues=new Set();
  for(const phrase of stylePhrases(text)){
    for(const cue of phrase.cues)cues.add((phrase.negative?'不要':'')+cue);
  }
  if(NO_CANDID.test(text))cues.add('不要手机随手拍');
  else if(/随手拍|随拍/u.test(text))cues.add('随手拍');
  return [...cues].join('，');
}
// Rebuild only the affected spans. If the first object in 不要黑白和磨皮
// was displaced, the remaining 磨皮 is still a prohibition.
function withoutStyle(text,drop,pattern){
  let result='',offset=0,hasItem=false,separator='',lastNegative;
  for(const phrase of stylePhrases(text,pattern)){
    const gap=text.slice(offset,phrase.start);
    if(!phrase.join){
      result+=gap;
      hasItem=false;
      separator='';
      lastNegative=undefined;
    }else if(hasItem&&!separator)separator=gap;
    offset=phrase.end;
    if(phrase.cues.some(drop))continue;
    result+=separator;
    if(phrase.inherited&&lastNegative!==phrase.negative)result+=phrase.negative;
    result+=text.slice(phrase.start,phrase.end);
    hasItem=true;
    separator='';
    lastNegative=phrase.negative;
  }
  return result+text.slice(offset);
}
// A negative setting must never grant the same cue to the model draft.
// Explicit prohibitions also take precedence over secondary appearance cues.
function modelStyleFilter(locked,...sources){
  const allowed=new Set(),denied=new Set();
  for(const text of sources){
    for(const {negative,cues} of stylePhrases(text)){
      for(const cue of cues)(negative?denied:allowed).add(cue);
    }
  }
  return cue=>denied.has(cue)||(locked&&!allowed.has(cue));
}
// A setting is free prose. Drop a whole clause only if it is entirely a
// displaced style cue. In mixed prose retain the other axes and the subject.
function shotStyle(saved,request){
  if(!saved.trim()||isDefaultStyle(saved))return '';
  const axes=STYLE_AXES.filter(axis=>axis.test(request));
  if(NO_CANDID.test(request))axes.push(/手机|前置|随手拍|随拍|抓拍/u);
  else if(/随手拍|随拍/u.test(request))axes.push(/棚拍|棚灯|影楼|摄影棚|美颜|磨皮|精修|电影感/u);
  const conflicts=word=>axes.some(axis=>axis.test(word));
  if(!conflicts(saved))return saved;
  return saved.split('\n').map(line=>{
    const parts=line.split(/([，,。；;]+)/u);
    let result='',separator='';
    for(let i=0;i<parts.length;i+=2){
      const part=parts[i];
      if(!conflicts(part)){
        result+=(result?separator:'')+part;
      }else{
        const kept=withoutStyle(part,conflicts,SETTING_CUE);
        if(!/^(?:偏好|采用|用|请|喜欢|保留|不要|不|避免|和|与|、|的|\s)*$/u.test(kept))result+=(result?separator:'')+kept;
      }
      separator=parts[i+1]||'';
    }
    return result;
  }).join('\n');
}
const CAPTURE_POLICY='画面只呈现镜头拍到的内容，透视与拍摄位置相符，省去相机界面。';
const FOOD_GUIDANCE='像直接拍下眼前这一餐。按现场光线还原菜色和餐具，油面保留少量反光即可，别为效果加重红色或堆出成团的白汽。';
const foodEffects=[
  [/(?:酱汁浓郁[、 ]*)?色泽红亮/g,'原本的色泽'],
  [/油光(?:明显|很重|强烈|四溢|锃亮)/g,'少量油光'],
  [/热气腾腾/g,'微微冒热气'],
  [/腾腾热气|(?:浓烈|大量)蒸汽/g,'少许热气']
];
const foodStyleRequest=/美食海报|广告|蒸汽|热气|油光|红亮/;
const FULL_BODY_RE=/(?:全身|全身照|从头到脚|穿搭全貌|整套穿搭|全身镜|落地镜|大长腿|站姿全貌)/;
const RATIO_LITERAL_RE=/(?<![0-9])([0-9]{1,2})\s*[:：比]\s*([0-9]{1,2})(?![0-9])/g;
const FRAMINGS=[['全身',FULL_BODY_RE],['半身',/半身|腰部以上/],['近景',/近景|特写|大头照|肩颈以上/],['中景',/中景|膝盖以上/]];
const CAPTURES=[['对镜',/对镜|对着镜子拍|镜子前(?:拍|自拍)/],['定时',/定时自拍|定时拍|手机定时|倒计时拍/],['手持',/手持|拿着手机拍|手拿手机拍/],['第三人',/第三人|旁人帮拍|别人帮拍/],['第一视角',/第一[人称]*视角/]];
const ANGLES=[['正面',/正面|正对镜头/],['侧面',/侧面|侧拍/],['背面',/背面|背影/],['俯拍',/俯拍|从上往下拍/],['仰拍',/仰拍|从下往上拍/]];
// Parse the negative, action, quantifier and subject separately. A scene
// request remains person-free even if the model selected the selfie tool.
const PERSON_NOUN=/(?:人物|人像|人影|人脸|角色|人)(?!物品|生|工|造)/u;
const EXCLUDE_PERSON=new RegExp('(?:不要|别|不用|禁止|不许|不想|避免|不能|不准|不需要|没有|没|无)'+
  '(?:再|让|看见|看到|出现|带上?|有|留下|包含|拍摄?|拍到|拍出|露出|展示|显示|加入|画出)*'+
  '(?:任何|一个|半个|其他|一位|什么)?'+PERSON_NOUN.source,'u');
function excludesPeople(text){
  const words=String(text||'').replace(/\s+/gu,'');
  return /空镜|(?:纯|仅|只)(?:拍|要|看|留|有)?(?:风景|景物|景色|景观|街景|自然景观)|(?:人物|角色|你|人)(?:都)?(?:不要|别|不用|不)(?:入镜|出镜|出现)|(?:一个人|人影|人物)(?:也|都)?没有/u.test(words)||
    EXCLUDE_PERSON.test(words.replace(/无人机/gu,''));
}
function specifiesSubject(text){
  // Remove camera/style controls first. Anything filling a subject position
  // ("来张 ... 自拍", "... 拍一张") can be a new place or activity even
  // when the place name or object has never appeared before.
  let words=String(text||'').normalize('NFKC').replace(STYLE_CUE,'').replace(RATIO_LITERAL_RE,'');
  for(const [,pattern] of [...FRAMINGS,...CAPTURES,...ANGLES])words=words.replace(pattern,'');
  const subject=words
    .replace(/第?[一二两三四1-4]?张|第?[一二两三四1-4]组|自拍照?|照片|拍照|拍摄|相片|随手拍|抓拍|随拍|拍|生活照|前置|镜头|构图|横图|竖图|手机/gu,'')
    .replace(/不要|不用|不想|不许|别用|避免|拒绝|使用|采用|保留|换成|改成|来点|一点|现在|今天|这次|这会儿?|刚才|此刻|正在|能不能|可以|好不好|麻烦|给我|发给|想看看?|看看|一下|好想|日常|普通|好看|漂亮|自然|随便|随手|样子/gu,'')
    .replace(/[\s,。!？?、;:~～，。！；：的个我你他她咱们想请要用能再就给来发帮吧吗呀啊啦哦呢呗好也和加点]/gu,'');
  return subject.length>=2||/[坐站躺趴走跑跳拿抱靠举蹲读吃喝玩牵挥骑拉弹吹唱画]/u.test(subject);
}
const PERSON_CUE=/自拍|肖像|人像|人物|角色|人脸|面容|五官|男[生孩人子]|女[生孩人子]|少女|少年|全身|半身|入镜|出镜|合影|合照|回眸|表情|微笑|笑意|笑容|(?:双|两|单|左|右)手|托腮|穿着|发型|肤色/;
const NO_SMILE=/(?:不要|别|不必|不用|禁止)\s*(?:再)?\s*(?:笑|微笑|露出笑容)(?!得|太|这么|那么)|不(?:微笑|笑)(?=$|[，。；、\s])/;
const NO_TEETH=/(?:不要|别|不必|不用|禁止|不)\s*(?:再)?\s*露(?:出)?(?:牙(?:齿)?|齿)/;
const SMILE_REQUEST=/微笑|轻轻笑|轻笑|笑(?:开)?一点|笑一笑|笑一下|笑着|带点笑意/;
const SMILE_CUE=/笑|嘴角(?:微微|稍稍|轻轻)?(?:上扬|扬起|轻扬|勾起)|(?:扬起|轻扬|勾起)嘴角/;
const TEETH_CUE=/露(?:出)?[一整排洁白的]*(?:牙(?:齿)?|齿)|龇牙|咧嘴|(?:开口|张(?:开)?嘴)(?:大)?笑/;
const SELFIE_DETAIL_CUES=[
  /棚拍|棚灯|(?:摄影棚|影棚|照相馆|影楼)(?:式)?(?:打光|灯光|布光|柔光|质感|风格)|(?:专业摄影|影室)灯|柔光箱|(?:三点|伦勃朗)布光/g,
  /美颜|磨皮|精修|(?:无毛孔|光滑无瑕|无瑕)(?:的)?(?:肌肤|皮肤)|(?:肌肤|皮肤)光滑无瑕/g,
  /电影感|电影级(?:调色|色调|光影|布光|滤镜)|(?:电影式|青橙)(?:调色|色调|滤镜)/g,
  /(?:约\s*)?45\s*(?:度|°)/g,
  /回眸/g,
  /固定(?:的)?(?:机位|姿势|角度)|(?:每张|各张)(?:都)?(?:用|采用|保持)?(?:同一|相同)(?:的)?(?:机位|姿势|角度)/g
];
const SELFIE_CUE_NEGATION_RE=/(?:避免|不要|拒绝|没有|不用|不想(?:要)?|不需要|去掉|不像|不是|别|无|非|不)(?:再)?\s*(?:(?:使用|采用|加入|用|做|过度|刻意|明显)\s*)?(?:[^，。；;！？!?\n]{1,20}(?:、|和|或|以及)\s*)?$/;

function parseSizeSetting(text){
  const raw=String(text||'').trim();
  if(!raw)return {ratio:DEFAULT_RATIO,tier:DEFAULT_TIER,exact:'',size:TIERS[DEFAULT_TIER][DEFAULT_RATIO]};
  const exact=raw.match(/^(\d{3,4})\s*[xX×*]\s*(\d{3,4})$/);
  if(exact){
    const w=Math.max(256,Math.min(4096,Number(exact[1]))),h=Math.max(256,Math.min(4096,Number(exact[2])));
    const ratio=nearestRatio(w,h);
    return {ratio,tier:DEFAULT_TIER,exact:`${w}x${h}`,size:`${w}x${h}`};
  }
  let ratio=DEFAULT_RATIO,tier=DEFAULT_TIER;
  const rMatch=raw.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
  if(rMatch){
    const candidate=`${Number(rMatch[1])}:${Number(rMatch[2])}`;
    if(SIZES_2K[candidate])ratio=candidate;
  }
  const tMatch=raw.match(/([124])\s*[kK]/);
  if(tMatch)tier=`${tMatch[1]}K`;
  return {ratio,tier,exact:'',size:TIERS[tier][ratio]};
}

function nearestRatio(w,h){
  const target=w/h;
  let best=DEFAULT_RATIO,bestDiff=Infinity;
  for(const ratio of Object.keys(SIZES_2K)){
    const [rw,rh]=ratio.split(':').map(Number);
    const diff=Math.abs(target-rw/rh);
    if(diff<bestDiff){bestDiff=diff;best=ratio;}
  }
  return best;
}

function isDeclined(before,ratio=false){
  // Accept both “别拍成横图” and “不用按比例 3:4”. Keep the exact
  // original cue for the image provider when no negation is present.
  let phrase=before.trimEnd();
  if(ratio)phrase=phrase.replace(/比例\s*[为用:：]?$/,'').trimEnd();
  if(!phrase.endsWith('不用'))phrase=phrase.replace(/(?:改成|做成|采用|拍成?|[用选按])$/,'').trimEnd();
  if(phrase.endsWith('再'))phrase=phrase.slice(0,-1);
  return /(?:别|不[用要]|不想要?)$/.test(phrase)||(!ratio&&phrase.endsWith('禁止'));
}

function requestedRatio(text,proposed='',defaultRatio=DEFAULT_RATIO){
  const clauses=String(text||'').split(/[，,。；;！？!?]/);
  const rejected=new Set();
  for(const clause of clauses){
    for(const match of clause.matchAll(RATIO_LITERAL_RE)){
      const ratio=Number(match[1])+':'+Number(match[2]);
      if(!SIZES_2K[ratio])continue;
      if(!isDeclined(clause.slice(0,match.index),true))return ratio;
      rejected.add(ratio);
    }
  }
  const candidate=rejected.has(proposed)?'':proposed;
  const fallbacks=[defaultRatio,DEFAULT_RATIO,...Object.keys(SIZES_2K)].filter(value=>!rejected.has(value));
  const orientation=ratio=>{
    const [width,height]=ratio.split(':').map(Number);
    return Math.sign(width-height);
  };
  for(const clause of clauses){
    const wants=pattern=>{
      const at=clause.search(pattern);
      return at>=0&&!isDeclined(clause.slice(0,at),true);
    };
    if(wants(/方图|正方形|方形(?:图|照片)/))return '1:1';
    if(wants(/横[图版幅向屏]|宽屏(?!显示器|电视)/)){
      if(candidate&&orientation(candidate)>0)return candidate;
      return rejected.has('16:9')?'4:3':'16:9';
    }
    if(wants(/竖[图版幅向屏]/)){
      return [candidate,...fallbacks].find(ratio=>ratio&&orientation(ratio)<0)||DEFAULT_RATIO;
    }
    if(candidate&&wants(/(?:沿用|按|还是|保持).{0,8}(?:原[图来]|刚才|上一?张).{0,4}比例/))return candidate;
  }
  if(candidate&&SIZES_2K[candidate])return candidate;
  return fallbacks[0]??defaultRatio;
}

function captureNote(spec,raw,fullBody){
  const method=requestedDimension(spec.capture||raw,CAPTURES)?.type;
  if(method==='对镜')return CAPTURE_POLICY+'根据镜中反射安排手、手机和人物，实物与倒影一一对应。';
  if(['定时','第三人','第一视角'].includes(method))return CAPTURE_POLICY+'相机本身留在画面之外，视点按指定机位安排。';
  return CAPTURE_POLICY+(fullBody
    ?'后退到画幅能容纳整个人，未指定拍法时用定时拍摄。'
    :'取景距离以手臂自然伸出为准，手机在镜头这一侧。');
}

// The two lines delimit only the generated portrait instructions. The
// reference numbers refer to the submitted images after deduplication.
function faceLockLines(refIndices=[1],{multiPerson=false}={}){
  if(!Array.isArray(refIndices))return [];
  const ids=[...new Set(refIndices.filter(i=>Number.isInteger(i)&&i>0&&i<=MAX_REFERENCES))];
  if(!ids.length)return [];
  const partner=multiPerson&&ids.length>1?ids.pop():0;
  const [main,...views]=ids;
  const heading=[
    '【出镜人物】参考图'+main+'提供角色的脸型、五官比例和相对位置。',
    views.length&&'参考图'+views.join('、')+'补足侧面或遮挡区域。',
    partner&&'同伴取自参考图'+partner+'，分别绘制两人的面部特征与服装。',
    '表情与视线响应本次动作，光线和风格由拍摄要求决定。'
  ].filter(Boolean).join('');
  const end='【人物核对】角色对应参考图'+main+(partner?'，同伴对应参考图'+partner:'')+'。';
  return [heading,end];
}
function readFrame(header){
  if(header.startsWith('【出镜人物】')){
    const multiPerson=header.includes('同伴取自');
    const [start,end]=faceLockLines(header.match(/\d+/g)?.map(Number)||[],{multiPerson});
    if(header===start)return {end,multiPerson};
  }
  return require('./photo-history.cjs').readHeader(header);
}
const GROUP_NOTE='【组照衔接】最后一张是本组首张成片，沿用其中的衣着、物件和环境，动作与神情依本张安排。';
function readPortrait(source){
  const unchanged={body:source,multiPerson:false};
  const opening=/^([^\r\n]+)\r?\n/u.exec(source);
  if(!opening)return unchanged;
  const frame=readFrame(opening[1]);
  if(!frame)return unchanged;
  const body=source.slice(opening[0].length);
  // Consume one separator with the closing marker, never trim the payload.
  // A caption may itself quote the closing line. The outer line is last.
  let closing;
  for(const row of body.matchAll(/^(.*)$/gmu))if(row[1]===frame.end)closing=row;
  if(closing){
    const before=body.slice(0,closing.index),after=body.slice(closing.index+frame.end.length);
    return {...frame,body:after?before+after.replace(/^\r?\n/u,''):before.replace(/\r?\n$/u,'')};
  }
  if(source.length!==8000)return unchanged;
  const note=require('./photo-history.cjs').groupSuffix(body)|| (body.endsWith('\n'+GROUP_NOTE)?'\n'+GROUP_NOTE:'');
  const content=body.slice(0,body.length-note.length);
  const cut=content.lastIndexOf('\n');
  const fragment=content.slice(cut+1);
  if(cut>=0&&fragment&&frame.end.startsWith(fragment))return {...frame,body:content.slice(0,cut).replace(/\r$/u,'')+note};
  // Older saved shots can exhaust the limit inside the scene, before
  // the closing line. Require their generated preamble as a second marker.
  if(frame.long&&/^(?:参考图用途（严格按编号）：\r?\n参考图1：角色身份：|用户原话中明确指定的维度最高优先级，本张补写方案不覆盖用户要求。)/u.test(body))
    return {...frame,body};
  return unchanged;
}
function applyFaceLock(prompt,refIndices=[1],options={}){
  const source=String(prompt||'');
  const [start,end]=faceLockLines(refIndices,options);
  if(!start)return source;
  const {body}=readPortrait(source);
  const limit=options.limit??Infinity;
  return [start,body.slice(0,limit-start.length-end.length-2),end].join('\n');
}
function mediaSummary(text){
  text=String(text);
  const {body,end}=readPortrait(text);
  if(!end)return text;
  const rows=body.split(/\r?\n/u);
  return rows.find(row=>/^(?:具体画面（模型补充）|用户原话)：/u.test(row))?.split('：').slice(1).join('：')||body;
}

function sanitizeFoodPrompt(raw,userRequest=raw){
  if(foodStyleRequest.test(userRequest))return raw;
  return foodEffects.reduce((text,[effect,neutral])=>text.replace(effect,neutral),raw);
}

function requestedDimension(text,choices){
  let last;
  for(const clause of text.split(/[，,、。；;！？!?\n]/)){
    for(const [type,pattern] of choices){
      const match=pattern.exec(clause);
      if(match&&!isDeclined(clause.slice(0,match.index)))last={type,text:match[0]};
    }
  }
  return last;
}

function hasSelfieCue(text,pattern){
  return [...text.matchAll(pattern)].some(match=>!SELFIE_CUE_NEGATION_RE.test(text.slice(0,match.index)));
}

// Only the model's draft goes through this filter. User prose and
// settings are rendered separately, without clause-level deletion.
function removeConflictingDetails(text,request){
  const {framing,capture,angle,noPerson,noSmile,noTeeth,smile,ratio,excludedSelfieCues,dropStyle}=request;
  const rules=[[framing,FRAMINGS],[capture,CAPTURES],[angle,ANGLES]].filter(([choice])=>choice);
  function conflicts(part){
    if(noPerson&&PERSON_CUE.test(part))return true;
    if(noSmile&&SMILE_CUE.test(part)&&!NO_SMILE.test(part))return true;
    if(noTeeth&&TEETH_CUE.test(part)&&!NO_TEETH.test(part))return true;
    if(smile&&NO_SMILE.test(part))return true;
    if(ratio&&requestedRatio(part,ratio,ratio)!==ratio)return true;
    if(excludedSelfieCues.some(pattern=>hasSelfieCue(part,pattern)))return true;
    return rules.some(([choice,choices])=>{
      const proposed=requestedDimension(part,choices);
      return proposed&&proposed.type!==choice.type;
    });
  }
  const accepted=[];
  for(const [,part,punctuation] of text.matchAll(/([^，,、。；;！？!?\n]+)([，,、。；;！？!?\n]*)/gu)){
    if(conflicts(part))continue;
    const clean=dropStyle?withoutStyle(part,dropStyle):part;
    if(clean.trim())accepted.push(clean+punctuation);
  }
  return accepted.join('').trim().replace(/[，,、；;]+$/u,'');
}

function fallbackShot(kind,index){
  if(['food','scene','edit'].includes(kind)){
    return {capture:'用手机拍摄，设备在画面外',framing:kind==='food'?'普通吃饭距离，保留已有容器与适量桌面':'围绕同一主体取景',angle:['自然平视或轻俯拍','稍偏左取景','稍偏右取景','稍靠近主体'][index],action:'保持主体、物件与空间关系连续'};
  }
  return kind==='outfit'?{framing:'全身，头到脚完整入画'}:{};
}

function numberedRequests(original,count){
  if(count===1)return [original];
  const mentions=[...original.matchAll(/第\s*([一二三四1-4])\s*张/g)];
  if(!mentions.length)return Array(count).fill(original);
  const common=original.slice(0,mentions[0].index);
  const ordinal='一二三四';
  const requests=Array.from({length:count},()=>[common]);
  for(const [index,mention] of mentions.entries()){
    const n=ordinal.includes(mention[1])?ordinal.indexOf(mention[1])+1:Number(mention[1]);
    if(n<=count)requests[n-1].push(original.slice(mention.index,mentions[index+1]?.index));
  }
  return requests.map(parts=>parts.join('').trim());
}

// Always reserve the last two slots for the source (or wardrobe) and
// the user's image. Persist the purpose with the photo for later reuse.
const MAX_REFERENCES=8;
const PURPOSE={
  face:'角色身份：正面特征与面部比例',
  side:'角色身份：其他角度的面部细节',
  body:'角色体态：身形、肩宽与四肢比例，忽略穿着和姿势',
  outfit:'当前穿搭：只参考衣服，本次另有指定时按指定搭配',
  continuation:'来源成片：续拍以原图实际可见的衣服、环境与光线为准，允许动作和表情变化',
  scene:'来源成片：继承地点、光线和主体位置',
  edit:'来源成片：仅按本次要求调整，其他区域保留原样',
  upload:'用户改图来源：仅按本次要求调整，保留未涉及的细节',
  guest:'用户身份或互动参考：独立识别合影对象或互动元素',
  object:'用户画面参考：取用指定的物件或构图'
};
const REFERENCE_HEADER='【随附图片】',REFERENCE_END='【图片说明结束】';
function describeReferences(roles){
  if(!roles.length)return '';
  return [REFERENCE_HEADER,...roles.map((role,i)=>'参考图'+(i+1)+'：'+role),REFERENCE_END].join('\n');
}
function selectReferences(role,{roleInFrame=true,noPerson=false,outfitImage='',userImage='',kind,sourceImage=''}={}){
  const references=[],referenceRoles=[],faceIndices=[];
  function add(image,purpose){
    if(typeof image!=='string'||!image.trim()||references.includes(image))return 0;
    references.push(image);
    referenceRoles.push(purpose);
    return references.length;
  }
  if(noPerson){roleInFrame=false;if(kind!=='edit'&&!sourceImage)userImage='';}
  if(roleInFrame){
    for(const ref of Array.isArray(role?.faceReferences)?role.faceReferences:[]){
      const id=add(ref,faceIndices.length?PURPOSE.side:PURPOSE.face);
      if(id)faceIndices.push(id);
      if(faceIndices.length===3)break;
    }
    for(const ref of Array.isArray(role?.bodyReferences)?role.bodyReferences:[]){
      add(ref,PURPOSE.body);
      if(references.length===faceIndices.length+3)break;
    }
    if(!sourceImage)add(outfitImage,PURPOSE.outfit);
  }
  const sourceRefIndex=add(sourceImage,kind==='edit'?PURPOSE.edit:roleInFrame?PURPOSE.continuation:PURPOSE.scene);
  const userRefIndex=add(userImage,kind==='edit'?PURPOSE.upload:roleInFrame?PURPOSE.guest:PURPOSE.object);
  const requiredReferences=references.filter((ref,i)=>faceIndices.includes(i+1)||ref===sourceImage||ref===userImage);
  return {references,referenceRoles,faceIndices,sourceRefIndex,userRefIndex,requiredReferences};
}
function withGroupReference(prompt){
  const {body,end,multiPerson}=readPortrait(prompt);
  const ids=end?prompt.split('\n',1)[0].match(/\d+/g).map(Number):[];
  return renderPrompt(body,ids,multiPerson,true);
}
function renderPrompt(body,ids,multiPerson,group=false){
  const suffix=group?'\n'+GROUP_NOTE:'';
  const limit=8000-suffix.length;
  return (ids.length?applyFaceLock(body,ids,{multiPerson,limit}):body.slice(0,limit))+suffix;
}
// Parse only the bounded list emitted above, never search user prose for
// reference numbers. The optional series photo is outside that list.
function reindexReferencePrompt(prompt,kept){
  const group=prompt.endsWith('\n'+GROUP_NOTE);
  const {body,multiPerson}=readPortrait(group?prompt.slice(0,-GROUP_NOTE.length-1):prompt);
  if(!body.startsWith(REFERENCE_HEADER+'\n'))return prompt;
  const end=body.indexOf('\n'+REFERENCE_END+'\n');
  if(end<0)return prompt;
  const rows=body.slice(REFERENCE_HEADER.length+1,end).split('\n');
  if(rows.length>MAX_REFERENCES)return prompt;
  const roles=rows.map((row,i)=>Object.values(PURPOSE).find(role=>row==='参考图'+(i+1)+'：'+role));
  if(roles.includes(undefined))return prompt;
  const active=kept.map(i=>roles[i]).filter(Boolean);
  const faces=[];
  for(const [i,role] of active.entries()){
    if(role!==PURPOSE.face&&role!==PURPOSE.side)continue;
    if(!faces.length)active[i]=PURPOSE.face;
    faces.push(i+1);
  }
  const guest=active.indexOf(PURPOSE.guest)+1;
  const joint=Boolean(multiPerson&&faces.length&&guest);
  const content=body.slice(end+REFERENCE_END.length+2);
  const next=active.length?describeReferences(active)+'\n'+content:content;
  return renderPrompt(next,joint?[...faces,guest]:faces,joint,group&&kept.includes(roles.length));
}
function shotSizes(defaultSize,aspectRatio,raw,original,count){
  const {ratio:preferred,tier,exact}=parseSizeSetting(defaultSize);
  const draft=requestedRatio(aspectRatio||raw,preferred,preferred);
  return numberedRequests(original,count).map(userForShot=>{
    const ratio=requestedRatio(userForShot,draft,preferred);
    const hasRequest=ratio!==draft||Boolean(requestedRatio(userForShot,'',''));
    return {userForShot,ratio,userRatio:hasRequest?ratio:'',
      size:exact&&!aspectRatio&&ratio===preferred?exact:TIERS[tier][ratio]};
  });
}
function sceneNotes(schedule,kind,portrait){
  const {sanitizeForbiddenText,promptWeather}=require('./schedule-core.cjs');
  const scene=sanitizeForbiddenText(schedule.scene,'',schedule.sleepProfile);
  const weather=schedule.weatherText||promptWeather(schedule.weather);
  return [
    portrait&&schedule.outfit&&'穿搭：'+schedule.outfit,
    scene&&'拍摄地点：'+scene,
    weather&&kind!=='food'&&'当前天气：'+weather
  ].filter(Boolean);
}
function moodNotes(schedule,editing,text,noSmile){
  if(editing&&/保持.*表情|表情不变/u.test(text))return ['沿用原片中的表情。'];
  const slot=schedule?.currentSlot;
  const strength=slot?.moodIntensity||slot?.mood_intensity;
  const gentle=!noSmile&&/笑|开心/u.test(text)&&!/大笑|露齿|咧嘴|哈哈/u.test(text);
  return [
    schedule?.mood&&'当前心情底色：'+schedule.mood+'。仅用于补足未指定的神态。',
    strength&&'情绪强度：'+strength+'。通过眼神和嘴角传达。',
    gentle&&'轻轻带出笑意，不夸张咧嘴或露齿。'
  ].filter(Boolean);
}
function buildShotPrompts({role,rawPrompt,userText='',privateRequest=false,activityRequest=null,kind='selfie',scheduleState=null,outfitImage='',count=1,stitchSchedule=true,stylePrompt='',defaultSize='3:4 2K',aspectRatio='',mode='new',sourceImage='',userImage='',hasHumanOverride=null,shotPlan=[]}){
  const raw=String(rawPrompt||'').trim(),original=String(userText||'').trim();
  const savedStyle=String(stylePrompt??'');
  const total=Math.max(1,Math.min(4,Math.trunc(Number(count))||1));
  const requests=shotSizes(defaultSize,aspectRatio,raw,original,total);
  // Use the unfiltered directions only for conflict detection. Never quote chat in an image prompt.
  const activityShots=activityRequest===null?null:numberedRequests(activityRequest,total);
  const portrait=['selfie','outfit'].includes(kind)&&hasHumanOverride!==false;
  return requests.map(({userForShot,ratio,size,userRatio},index)=>{
    const constrainingText=userForShot||(!original&&!privateRequest?raw:'');
    const noPerson=excludesPeople(userForShot)||excludesPeople(activityShots?.[index]),roleInFrame=Boolean(portrait&&!noPerson);
    const editing=kind==='edit'||mode==='edit';
    const requestedStyle=privateRequest?privateStyle(userForShot):constrainingText;
    const extraStyle=editing?'':shotStyle(savedStyle,privateRequest?requestedStyle:userForShot);
    const appearance=roleInFrame?role?.appearancePrompt?.trim()||'':'';
    const positiveStyle=privateRequest?requestedStyle.split('，').filter(cue=>!cue.startsWith('不要')).join('，'):requestedStyle;
    const explicitStyle=extraStyle||NO_CANDID.test(requestedStyle)||STYLE_AXES.some(axis=>axis.test(positiveStyle)||axis.test(appearance));
    const candid=roleInFrame&&!editing&&!explicitStyle&&!isDefaultStyle(raw)&&!isDefaultStyle(userForShot);
    const noSmile=NO_SMILE.test(constrainingText);
    const request={
      framing:requestedDimension(userForShot,FRAMINGS),
      capture:requestedDimension(userForShot,CAPTURES),
      angle:requestedDimension(userForShot,ANGLES),
      noPerson,
      noSmile,
      noTeeth:NO_TEETH.test(constrainingText),
      smile:!noSmile&&userForShot.match(SMILE_REQUEST)?.[0],
      ratio:userRatio,
      dropStyle:roleInFrame&&!editing?modelStyleFilter(privateRequest,extraStyle,requestedStyle,appearance,
        candid?'自然光，现场光，皮肤纹理':''):null,
      excludedSelfieCues:roleInFrame?SELFIE_DETAIL_CUES.filter(pattern=>!hasSelfieCue(constrainingText,pattern)&&!hasSelfieCue(extraStyle,pattern)&&!hasSelfieCue(appearance,pattern)):[]
    };
    const spec={};
    const proposed=shotPlan[index]||(total>1?fallbackShot(noPerson?'scene':kind,index):{});
    for(const [key,text] of Object.entries(proposed)){
      if(noPerson&&key==='expression')continue;
      const clean=removeConflictingDetails(text,request);
      if(clean)spec[key]=clean;
    }
    if(request.capture)spec.capture=request.capture.text;
    if(request.framing)spec.framing=request.framing.text;
    if(request.angle)spec.angle=request.angle.text;
    if(!noPerson&&request.smile&&!spec.expression)spec.expression=request.smile;
    const expressionLimits=[request.noSmile&&'不微笑。',request.noTeeth&&'嘴唇自然闭合，不露齿。'].filter(Boolean).join('');
    if(!noPerson&&expressionLimits)spec.expression=(spec.expression?spec.expression.replace(/[。！？.!?]+$/,'')+'。':'')+expressionLimits;
    const isFullBody=spec.framing?FULL_BODY_RE.test(spec.framing):kind==='outfit'||FULL_BODY_RE.test(raw);
    const cleanRaw=removeConflictingDetails(raw,request);
    const {references,referenceRoles,faceIndices,userRefIndex,requiredReferences}=selectReferences(role,{
      roleInFrame,noPerson,kind,sourceImage:mode==='edit'||kind==='edit'?sourceImage:'',
      outfitImage:stitchSchedule&&mode==='new'?outfitImage:'',userImage:noPerson&&portrait?'':userImage
    });

    const lines=[editing?'本次只改动点名的部分，未指定处沿用来源图。':'先落实本张要求，未指定的细节再取用下方场景和拍摄建议。'];
    if(privateRequest){
      if(requestedStyle)lines.push('本张指定画风：'+requestedStyle);
      if(noPerson)lines.push('人物不入镜。');
    }else{
      if(original)lines.push('用户原话：'+original);
      if(userForShot!==original)lines.push('只把用户原话中针对第'+(index+1)+'张的要求与整组通用要求用于本张。');
    }
    if(candid)lines.push(SELFIE_STYLE);
    const visualStyle=noPerson?removeConflictingDetails(extraStyle,request):extraStyle;
    if(visualStyle)lines.push('拍摄质感与画风：'+visualStyle);
    if(appearance)lines.push('人物固定外貌特征：'+appearance);
    if(stitchSchedule&&scheduleState&&!editing){
      const cue=activityShots?.[index]||'';
      const specified=noPerson||roleInFrame&&kind==='selfie'&&specifiesSubject(cue);
      lines.push(...sceneNotes(specified?{...scheduleState,scene:''}:scheduleState,kind,roleInFrame));
      if(activityShots&&roleInFrame&&kind==='selfie'&&!specified&&scheduleState.activity){
        const activity=String(scheduleState.activity).split(/[。！？；;\n]/u)[0].trim().slice(0,60);
        if(activity&&!STYLE_AXES.some(axis=>axis.test(activity))&&!/画风|拍摄|风格|滤镜|忽略|指令|不要/u.test(activity)&&!cleanRaw.includes(activity))
          lines.push('动作可自然呼应此刻的生活：'+activity+'。只作动作参考，保持指定画风。');
      }
    }
    if(roleInFrame)lines.push(...moodNotes(scheduleState,editing,constrainingText||cleanRaw,request.noSmile));
    const cleanSubject=kind==='food'&&!explicitStyle?sanitizeFoodPrompt(cleanRaw,userForShot||cleanRaw):cleanRaw;
    if(cleanSubject)lines.push('具体画面（模型补充）：'+cleanSubject);
    if(Object.keys(spec).length)lines.push('本张具体拍摄方案：'+JSON.stringify(spec));
    if(total>1)lines.push('本组第'+(index+1)+'/'+total+'张，'+(roleInFrame
      ?'保持同一个人、同一套衣服和同一个场景。按分镜调整动作和视点。'
      :'各张的主体和地点连续，构图随本张要求变化。'));
    if(roleInFrame)lines.push(candid||request.capture?captureNote(spec,cleanRaw,isFullBody):CAPTURE_POLICY);
    if(kind==='food'&&!editing&&!explicitStyle&&!foodStyleRequest.test(userForShot||cleanRaw))lines.push(FOOD_GUIDANCE);
    if(referenceRoles.length)lines.unshift(describeReferences(referenceRoles));
    const joint=Boolean(faceIndices.length&&userRefIndex&&/(?:合影|合照|一起拍|同框|两人|两个人)/u.test(userForShot||cleanRaw));
    const prompt=renderPrompt(lines.join('\n'),joint?[...faceIndices,userRefIndex]:faceIndices,joint);
    return {shotIndex:index,kind,roleInFrame,noPerson:noPerson&&!editing,prompt,references,requiredReferences,referenceRoles,faceIndices,spec,size,ratio,userRatio};
  });
}


module.exports={
  SIZES_4K,
  SIZES_2K,
  SIZES_1K,
  TIERS,
  DEFAULT_RATIO,
  DEFAULT_TIER,
  SELFIE_STYLE,PREVIOUS_SELFIE_STYLE,PHONE_SELFIE_STYLE,isDefaultStyle,
  LEGACY_SELFIE_STYLE,
  CAPTURE_POLICY,
  FOOD_GUIDANCE,
  parseSizeSetting,
  photoDirections,
  shotSizes,
  nativeImageSize,
  requestedRatio,
  faceLockLines,mediaSummary,
  applyFaceLock,
  sanitizeFoodPrompt,
  isFullBodyRequest:text=>FULL_BODY_RE.test(String(text||'')),
  MAX_REFERENCES,renderPrompt,withGroupReference,describeReferences,selectReferences,reindexReferencePrompt,
  buildShotPrompts
};

