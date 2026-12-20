// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const SIZES_4K={
  '1:1':'2880x2880','16:9':'3840x2160','9:16':'2160x3840','5:4':'3200x2560',
  '4:5':'2560x3200','4:3':'3264x2448','3:4':'2448x3264','3:2':'3504x2336',
  '2:3':'2336x3504','21:9':'3808x1632'
};

const SIZES_2K={
  '1:1':'2048x2048','16:9':'2048x1152','9:16':'1152x2048','5:4':'2080x1664',
  '4:5':'1664x2080','4:3':'2048x1536','3:4':'1536x2048','3:2':'2064x1376',
  '2:3':'1376x2064','21:9':'2016x864'
};

function halfSize(size){
  const [w,h]=String(size||'1536x2048').split('x').map(Number);
  return `${Math.floor(w/32)*16}x${Math.floor(h/32)*16}`;
}

const SIZES_1K=Object.fromEntries(Object.entries(SIZES_2K).map(([r,s])=>[r,halfSize(s)]));
const TIERS={'1K':SIZES_1K,'2K':SIZES_2K,'4K':SIZES_4K};
const DEFAULT_RATIO='3:4';
const DEFAULT_TIER='2K';
function nativeImageSize(model,size){
  if(!/(?:^|\/)(?:gpt-image-|chatgpt-image-)/i.test(model))return size;
  const [width,height]=String(size||SIZES_2K[DEFAULT_RATIO]).split('x').map(Number);
  return width>height?'1536x1024':height>width?'1024x1536':'1024x1024';
}

const SELFIE_STYLE='像聊天时临时拿起手机随手拍一张。用现场已有的光线，保留自然的皮肤纹理。距离、构图和表情跟着当时的场景走。默认避免棚拍打光、美颜磨皮、人像精修和电影感调色。';
const LEGACY_SELFIE_STYLE='手机前置随手拍质感，自然光影，真实生活气息，细节清晰';
// Lighting, retouching, colour and medium can be set independently. An
// explicit request replaces the matching part of the saved style for this
// shot only. Both historical built-ins mean "use the default".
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
    /^(?:请|我想|想|要|用|换成|改成|不要|别|不用|来点|这次|就|按|给我|只要|再|还是|保留|[，,、\s]|\d{1,2}[:：比]\d{1,2}|的|吧|和|点|风|效果)*$/u.test(line.replace(STYLE_CUE,''))||
    NO_SMILE.test(line)||NO_TEETH.test(line)
  ).join('\n');
}
function privateStyle(text){
  const cues=new Set();
  let end=-1,negative=false;
  for(const match of text.matchAll(STYLE_CUE)){
    if(match.index!==end)negative=SELFIE_CUE_NEGATION_RE.test(text.slice(Math.max(0,match.index-60),match.index));
    end=match.index+match[0].length;
    cues.add((negative?'不要':'')+match[0]);
  }
  if(NO_CANDID.test(text))cues.add('不要手机随手拍');
  else if(/随手拍|随拍/u.test(text))cues.add('随手拍');
  return [...cues].join('，');
}
function shotStyle(saved,request){
  if(!saved||saved===SELFIE_STYLE||saved===LEGACY_SELFIE_STYLE)return '';
  const overrides=STYLE_AXES.filter(axis=>axis.test(request));
  if(NO_CANDID.test(request))overrides.push(/手机|前置|随手拍|随拍|抓拍/u);
  else if(/随手拍|随拍/u.test(request))overrides.push(/棚拍|棚灯|影楼|摄影棚|美颜|磨皮|精修|电影感/u);
  if(!overrides.length)return saved;
  return saved.split(/[，,、。；;\n]+/u).filter(part=>part.trim()&&!overrides.some(axis=>axis.test(part))).join('，');
}
const CAPTURE_POLICY='按实际拍照的位置决定透视。成片不带快门键、取景框或多出来的设备。';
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
const NO_PERSON=/(?:不要|别|不用|禁止)\s*(?:有|让)?\s*(?:任何)?(?:人物|人|角色)(?:\s*(?:入镜|出镜|出现)|(?=$|[，。；、\s]))|(?:人物|角色|你|人)\s*(?:不要|别|不用|不)\s*(?:入镜|出镜|出现)/;
const PERSON_CUE=/自拍|肖像|人像|人物|全身|半身|入镜|出镜|合影|合照|回眸|表情|微笑|笑意|笑容/;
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
  const capture=requestedDimension(spec.capture||raw,CAPTURES)?.type;
  let direction;
  if(capture==='对镜'){
    direction='用镜中反射构图，持机的手和手机可以出现，倒影的位置、方向和数量要和实物对应。';
  }else if(capture==='定时'||capture==='第三人'||capture==='第一视角'){
    direction='从指定的机位取景，相机本身留在照片之外。';
  }else if(fullBody){
    direction='用足够的拍摄距离容纳整个人。未指定机位时优先架好手机倒计时，现场有镜子才考虑对镜取景。';
  }else{
    direction='近距离自拍时，按手臂自然伸出的距离取景，持机的手机一般不入画，无需特意找镜子。';
  }
  return CAPTURE_POLICY+direction;
}

const PORTRAIT_NOTICE='脸部参考图只用来认长相。';
function portraitCheck(primary,guest){
  return guest
    ?`身份复核：角色对照参考图${primary}，另一人对照参考图${guest}，各自应能单独认出。`
    :`身份复核：即使换了角度和表情，仍能从五官和下颌认出参考图${primary}里的本人。`;
}

// A reference index is its position in the actual provider request. In a joint
// portrait the last identity image belongs to the user, not to the role.
function faceLockLines(refIndices=[1],{multiPerson=false}={}){
  const indices=[...new Set(Array.isArray(refIndices)?refIndices.filter(i=>Number.isInteger(i)&&i>0):[])];
  if(!indices.length)return [];
  const guest=multiPerson&&indices.length>1?indices.pop():null;
  const [primary,...supporting]=indices;
  const binding=[
    `严格保持参考图${primary}对应人物的长相。以脸部轮廓、下巴形状、双眼间距和口鼻位置识别角色。`,
    PORTRAIT_NOTICE+'身份参考图不决定打光、构图、画风和修饰效果。',
    supporting.length&&`参考图${supporting.join('、')}只补主参考图看不到的脸部角度和遮挡细节，不能把几张脸合成一个新长相。`,
    guest&&`同框的另一人按参考图${guest}识别。两个人的脸和衣服分别对应，不能互换。`,
    '让眉眼、视线和嘴角跟随这次的动作和心情，无需模仿样片里的神情。'
  ].filter(Boolean).join('');
  return [binding,portraitCheck(primary,guest)];
}

// Only unpack Pipi's own saved portrait formats. An isolated opening phrase
// may be part of the user's composition request, including its first line.
function portraitDescription(source){
  const boundary=source.indexOf('\n');
  if(boundary<0)return source;
  const header=source.slice(0,boundary);
  const primary=header.match(/^严格保持参考图(\d+)对应人物的长相。/)?.[1];
  if(!primary&&!/^严格保持(?:参考图\d+(?:、\d+)*中(?:同一)?人物|每位人物的身份)/.test(header))return source;
  const body=source.slice(boundary+1);
  const guest=header.match(/同框的另一人按参考图(\d+)识别/)?.[1];
  const expected=primary?portraitCheck(primary,guest):null;
  for(const row of body.matchAll(/^(身份复核|再次强调)[：:]([^\r\n]*)(?:\r?\n|$)/gmu)){
    const matches=expected?row[0].trimEnd()===expected
      :row[1]==='再次强调'&&/^(?:每位)?人物的脸必须与/.test(row[2]);
    if(matches)return body.slice(0,row.index)+body.slice(row.index+row[0].length);
  }
  if(!header.includes(PORTRAIT_NOTICE)&&!header.includes('三视图只用来认长相。'))return source;
  // The 8000-character limit can cut the generated check mid-line, including
  // just before a reserved group-continuity note. Preserve other user text.
  if(expected&&source.length===8000){
    const last=body.lastIndexOf('\n最后一张参考图为本组首张成片，');
    const end=last>=0&&!body.includes('\n',last+1)?last:body.length;
    const start=body.lastIndexOf('\n',end-1)+1;
    const fragment=body.slice(start,end);
    if(fragment&&expected.startsWith(fragment))return body.slice(0,start)+body.slice(end);
  }
  return body;
}

function applyFaceLock(prompt,refIndices=[1],{multiPerson=false}={}){
  const source=String(prompt||'');
  if(!Array.isArray(refIndices)||!refIndices.length)return source;
  const [start,end]=faceLockLines(refIndices,{multiPerson});
  if(!start)return source;
  return [start,portraitDescription(source).replace(/^(?:\r?\n)+|(?:\r?\n)+$/g,''),end].join('\n');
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

// Remove recognizable contradictory phrases. The full wording still guides the image model.
function removeConflictingDetails(text,request){
  const {framing,capture,angle,noPerson,noSmile,noTeeth,smile,ratio,excludedSelfieCues,lockedStyle}=request;
  if(!framing&&!capture&&!angle&&!noPerson&&!noSmile&&!noTeeth&&!smile&&!ratio&&!lockedStyle&&!excludedSelfieCues.length)return text;
  return text.split(/([，,、。；;！？!?\n]+)/).flatMap((part,index,parts)=>{
    if(index%2||!part)return [];
    const shownFrame=framing&&requestedDimension(part,FRAMINGS);
    const shownCapture=capture&&requestedDimension(part,CAPTURES);
    const shownAngle=angle&&requestedDimension(part,ANGLES);
    const shownRatio=ratio&&requestedRatio(part,ratio,ratio);
    if((noPerson&&PERSON_CUE.test(part))||(noSmile&&SMILE_CUE.test(part)&&!NO_SMILE.test(part))||(noTeeth&&TEETH_CUE.test(part)&&!NO_TEETH.test(part))||(smile&&NO_SMILE.test(part))
      ||(shownFrame&&shownFrame.type!==framing.type)||(shownCapture&&shownCapture.type!==capture.type)
      ||(shownAngle&&shownAngle.type!==angle.type)
      ||(lockedStyle&&[...part.matchAll(STYLE_CUE)].some(([cue])=>!lockedStyle.has(cue)))
      ||excludedSelfieCues.some(pattern=>hasSelfieCue(part,pattern))
      ||(shownRatio&&shownRatio!==ratio))return [];
    return part+(parts[index+1]||'');
  }).join('').trim().replace(/[，,、；;]+$/,'');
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

// Three faces, three body views, a wardrobe or source photo and a user photo.
const MAX_REFERENCES=8;
const validReference=value=>typeof value==='string'&&value.trim().length>0;
const groupReferences=list=>Array.isArray(list)?list.filter(validReference).slice(0,3):[];
const REFERENCE_HEADER='参考图用途（严格按编号）：';
function describeReferences(roles){
  return roles.length?REFERENCE_HEADER+'\n'+roles.map((r,i)=>'参考图'+(i+1)+'：'+r).join('\n'):'';
}
// Only rebind the generated reference block. A user's own numbered text is literal.
function reindexReferencePrompt(prompt,kept){
  const body=portraitDescription(prompt),lines=body.split('\n');
  if(lines[0]!==REFERENCE_HEADER)return prompt;
  const roles=[];
  while(lines[roles.length+1]?.startsWith('参考图'+(roles.length+1)+'：')){
    roles.push(lines[roles.length+1].slice('参考图1：'.length));
  }
  const referenceRoles=[],faceIndices=[];
  let guest=0;
  for(const index of kept){
    let role=roles[index];
    if(!role)continue; // An extra group-continuity photo has no numbered role.
    if(role.startsWith('角色身份：')){
      if(!faceIndices.length)role=role.replace('补充脸部角度','主脸锚点，权重最高');
      faceIndices.push(referenceRoles.length+1);
    }
    if(role.startsWith('用户身份'))guest=referenceRoles.length+1;
    if(!faceIndices.length)role=role.replace('，人物身份仍按原始身份图','');
    referenceRoles.push(role);
  }
  const multiPerson=Boolean(faceIndices.length&&guest&&prompt.slice(0,prompt.indexOf('\n')).includes('同框的另一人按参考图'));
  // Source and user instructions live directly after the generated role rows.
  // Stop at the first prose line, even if a later user line resembles an instruction.
  let offset=roles.length+1;
  const result=[];
  while(offset<lines.length){
    const line=lines[offset];
    const match=/^(?:基于|以)?参考图(\d+)(?:是用户本次提供的图片。|做局部或延续修改，|继续拍摄同一主体，|为改图来源，)/.exec(line);
    if(!match)break;
    offset++;
    const number=kept.indexOf(Number(match[1])-1)+1;
    if(!number)continue;
    const note=line.replace('参考图'+match[1],'参考图'+number);
    result.push(faceIndices.length?note:note.replace('人物身份以原始身份参考图为准；',''));
  }
  result.push(...lines.slice(offset));
  const last=result.length-1;
  if(result[last]?.startsWith('最后一张参考图为本组首张成片，')){
    if(!kept.includes(roles.length))result.pop();
    else if(!faceIndices.length)result[last]=result[last].replace('原始身份图继续决定人物长相，','');
  }
  if(referenceRoles.length)result.unshift(describeReferences(referenceRoles));
  return applyFaceLock(result.join('\n'),multiPerson?[...faceIndices,guest]:faceIndices,{multiPerson}).slice(0,8000);
}
function selectReferences(role,{roleInFrame=true,outfitImage='',userImage='',kind,sourceImage=''}={}){
  const references=[],referenceRoles=[],faceIndices=[];
  const add=(image,purpose)=>{
    if(!validReference(image)||references.includes(image))return 0;
    references.push(image);referenceRoles.push(purpose);return references.length;
  };
  if(roleInFrame){
    for(const image of groupReferences(role?.faceReferences)){
      const number=add(image,'角色身份：'+(faceIndices.length?'补充脸部角度':'主脸锚点，权重最高')+'，只参考脸型和五官比例，不固定表情、衣服或背景');
      if(number)faceIndices.push(number);
    }
    for(const image of groupReferences(role?.bodyReferences))add(image,'角色体态：仅参考身高、肩宽、腰身和腿部比例，不复制脸、衣服、姿势和背景');
    if(!sourceImage)add(outfitImage,'当前穿搭：只参考衣服，用户指定其他衣服时按用户要求');
  }
  const sourceRefIndex=add(sourceImage,roleInFrame
    ?'来源成片：延续实际可见的衣服、主体和环境'+(faceIndices.length?'，人物身份仍按原始身份图':'')
    :'来源成片：保留未要求调整的主体与细节');
  const userRefIndex=add(userImage,kind==='edit'?'用户改图来源：保留未要求修改的主体与细节'
    :roleInFrame?'用户身份或互动参考：逐人绑定，不与角色身份混合':'用户画面参考：参考本次指定的物件、地点或构图');
  return {references,referenceRoles,faceIndices,sourceRefIndex,userRefIndex};
}
function shotSizes(defaultSize,aspectRatio,raw,original,count){
  const parsed=parseSizeSetting(defaultSize);
  const proposed=requestedRatio(aspectRatio||raw,parsed.ratio,parsed.ratio);
  return numberedRequests(original,count).map(userForShot=>{
    const ratio=requestedRatio(userForShot,proposed,parsed.ratio);
    const size=parsed.exact&&!aspectRatio&&ratio===parsed.ratio?parsed.exact:TIERS[parsed.tier][ratio];
    const userRatio=ratio!==proposed||requestedRatio(userForShot,'','')?ratio:'';
    return {userForShot,ratio,size,userRatio};
  });
}
function buildShotPrompts({role,rawPrompt,userText='',privateRequest=false,kind='selfie',scheduleState=null,outfitImage='',count=1,stitchSchedule=true,stylePrompt='',defaultSize='3:4 2K',aspectRatio='',mode='new',sourceImage='',userImage='',hasHumanOverride=null,shotPlan=[]}){
  const raw=String(rawPrompt||'').trim(),original=String(userText||'').trim();
  const savedStyle=stylePrompt?.trim();
  const total=Math.max(1,Math.min(4,Math.trunc(Number(count))||1));
  const requests=shotSizes(defaultSize,aspectRatio,raw,original,total);
  const portrait=kind!=='edit'&&(hasHumanOverride??(kind==='selfie'||kind==='outfit'));
  const {sanitizeForbiddenText,promptWeather}=require('./schedule-core.cjs');

  return requests.map(({userForShot,ratio,size,userRatio},index)=>{
    const constrainingText=userForShot||(!original&&!privateRequest?raw:'');
    const noPerson=NO_PERSON.test(userForShot),roleInFrame=Boolean(portrait&&!noPerson);
    const editing=kind==='edit'||mode==='edit';
    const requestedStyle=privateRequest?privateStyle(userForShot):constrainingText;
    const extraStyle=editing?'':shotStyle(savedStyle,privateRequest?requestedStyle:userForShot);
    const appearance=roleInFrame?role?.appearancePrompt?.trim()||'':'';
    const positiveStyle=privateRequest?requestedStyle.split('，').filter(cue=>!cue.startsWith('不要')).join('，'):requestedStyle;
    const explicitStyle=extraStyle||NO_CANDID.test(requestedStyle)||STYLE_AXES.some(axis=>axis.test(positiveStyle)||axis.test(appearance));
    const candid=roleInFrame&&!editing&&!explicitStyle;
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
      lockedStyle:privateRequest&&roleInFrame&&!editing
        ?new Set([extraStyle,positiveStyle,appearance,candid?'自然光，现场光，皮肤纹理':''].join('，').match(STYLE_CUE)):null,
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
    const {references,referenceRoles,faceIndices,sourceRefIndex,userRefIndex}=selectReferences(role,{
      roleInFrame,kind,sourceImage:mode==='edit'||kind==='edit'?sourceImage:'',
      outfitImage:stitchSchedule&&mode==='new'?outfitImage:'',userImage:noPerson&&portrait?'':userImage
    });

    const lines=['用户原话中明确指定的维度最高优先级，本张补写方案不覆盖用户要求。'];
    if(privateRequest){
      if(requestedStyle)lines.push('本张指定画风：'+requestedStyle);
      if(noPerson)lines.push('人物不入镜。');
    }else{
      if(original)lines.push('用户原话：'+original);
      if(userForShot!==original)lines.push('只把用户原话中针对第'+(index+1)+'张的要求与整组通用要求用于本张。');
    }
    if(candid)lines.push(SELFIE_STYLE);
    if(extraStyle)lines.push('拍摄质感与画风：'+extraStyle);
    if(appearance)lines.push('人物固定外貌特征：'+appearance);
    if(stitchSchedule&&scheduleState&&mode==='new'&&kind!=='edit'){
      const scene=sanitizeForbiddenText(scheduleState.scene,'',scheduleState.sleepProfile);
      const weather=scheduleState.weatherText||promptWeather(scheduleState.weather)||'';
      const lifeParts=[];
      if(roleInFrame&&scheduleState.outfit)lifeParts.push('今日穿搭服饰：'+scheduleState.outfit);
      if(scene)lifeParts.push('当前所处环境场景：'+scene);
      if(weather&&kind!=='food')lifeParts.push('当前天气：'+weather);
      if(lifeParts.length)lines.push(lifeParts.join('；'));
    }
    if(roleInFrame){
      if(mode==='edit'&&/保持.*表情|表情不变/.test(constrainingText))lines.push('保持来源成片实际可见的表情。');
      else{
        const intensity=scheduleState?.currentSlot?.moodIntensity||scheduleState?.currentSlot?.mood_intensity;
        const mood=scheduleState?.mood;
        if(intensity)lines.push('当前情绪强度：'+intensity+'，用自然眉眼和嘴角变化表达，不强行夸张。');
        if(mood)lines.push('当前心情底色：'+mood+'。表情优先遵从用户本次要求和本张方案，心情只补未指定部分。');
        if(!request.noSmile&&/笑|开心|微笑/.test(constrainingText||cleanRaw)&&!/大笑|露齿|咧嘴|哈哈/.test(constrainingText||cleanRaw))lines.push('自然笑意：眉眼柔和，嘴角轻扬，不夸张咧嘴或露齿。');
      }
    }
    const cleanSubject=kind==='food'&&!explicitStyle?sanitizeFoodPrompt(cleanRaw,userForShot||cleanRaw):cleanRaw;
    if(cleanSubject)lines.push('具体画面（模型补充）：'+cleanSubject);
    if(Object.keys(spec).length)lines.push('本张具体拍摄方案：'+JSON.stringify(spec));
    const referenceNotes=[];
    if(sourceRefIndex){
      if(kind==='edit')referenceNotes.push(`以参考图${sourceRefIndex}为改图来源，仅按本次要求调整，保留未要求改变的主体与细节。`);
      else if(roleInFrame)referenceNotes.push(`基于参考图${sourceRefIndex}做局部或延续修改，以原图实际可见的衣服、环境与光线为准，${faceIndices.length?'人物身份以原始身份参考图为准；':''}表情按本次要求与当前心情变化，只有明确要求才保持原表情。只按本次要求调整画面。`);
      else referenceNotes.push('基于参考图'+sourceRefIndex+'继续拍摄同一主体，以原图实际可见的环境与光线为准。');
    }
    if(userRefIndex){
      const purpose=kind==='edit'?'以这张图片为改图来源，仅按本次要求调整，保留未要求改变的主体与细节。'
        :roleInFrame?'请自然呼应或互动其中元素，不改变角色主身份特征。':'只参考用户本次指定的元素。';
      referenceNotes.push('参考图'+userRefIndex+'是用户本次提供的图片。'+purpose);
    }
    if(total>1)lines.push('本组第'+(index+1)+'/'+total+'张，'+(roleInFrame
      ?'保持同一个人、同一套衣服和同一个场景。角度、动作和表情按用户要求或当时的情境自然变化。'
      :'保持同一主体与环境，按本张方案调整未锁定的角度与构图。'));
    if(roleInFrame)lines.push(candid||request.capture?captureNote(spec,cleanRaw,isFullBody):CAPTURE_POLICY);
    if(kind==='food'&&!editing&&!explicitStyle&&!foodStyleRequest.test(userForShot||cleanRaw))lines.push(FOOD_GUIDANCE);
    if(referenceRoles.length)lines.unshift(describeReferences(referenceRoles),...referenceNotes);
    let prompt=lines.join('\n');
    if(faceIndices.length){
      const multiPerson=Boolean(userRefIndex&&!faceIndices.includes(userRefIndex)&&/(?:合影|合照|一起拍|同框|两人|两个人)/.test(userForShot||cleanRaw));
      const indices=multiPerson?[...faceIndices,userRefIndex]:faceIndices;
      prompt=applyFaceLock(prompt,indices,{multiPerson});
    }
    return {shotIndex:index,kind,roleInFrame,prompt:prompt.slice(0,8000),references,referenceRoles,faceIndices,spec,size,ratio,userRatio};
  });
}


module.exports={
  SIZES_4K,
  SIZES_2K,
  SIZES_1K,
  TIERS,
  DEFAULT_RATIO,
  DEFAULT_TIER,
  SELFIE_STYLE,
  LEGACY_SELFIE_STYLE,
  CAPTURE_POLICY,
  FOOD_GUIDANCE,
  parseSizeSetting,
  photoDirections,
  shotSizes,
  nativeImageSize,
  requestedRatio,
  faceLockLines,
  applyFaceLock,
  sanitizeFoodPrompt,
  isFullBodyRequest:text=>FULL_BODY_RE.test(String(text||'')),
  MAX_REFERENCES,describeReferences,selectReferences,reindexReferencePrompt,
  buildShotPrompts
};

