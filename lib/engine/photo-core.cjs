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
const PREVIOUS_SELFIE_STYLE='自然记录感的生活画面。沿用现场光源和环境色，保留真实的皮肤与材质纹理，构图随动作变化。年代、器物和拍摄方式以本张描述的人物与场景为准。';
const PHONE_SELFIE_STYLE='日常手机自拍。沿用现场光源和环境色，皮肤留有真实纹理，构图随动作变化，像发给朋友的生活照。';
const SELFIE_STYLE='像聊天时临时拿起手机随手拍一张。用现场已有的光线，保留自然的皮肤纹理。距离、构图和表情跟着当时的场景走。默认避免棚拍打光、美颜磨皮、人像精修和电影感调色。';
const LEGACY_SELFIE_STYLE='手机前置随手拍质感，自然光影，真实生活气息，细节清晰';
const isDefaultStyle=value=>[LEGACY_SELFIE_STYLE,PREVIOUS_SELFIE_STYLE,PHONE_SELFIE_STYLE,SELFIE_STYLE].includes(value);
const CAPTURE_POLICY='按实际拍照的位置决定透视。成片不带快门键、取景框或多出来的设备。';
const FOOD_GUIDANCE='像直接拍下眼前这一餐。按现场光线还原菜色和餐具，油面保留少量反光即可，别为效果加重红色或堆出成团的白汽。';
const FULL_BODY_RE=/(?:全身|全身照|从头到脚|穿搭全貌|整套穿搭|全身镜|落地镜|大长腿|站姿全貌)/;
const RATIO_LITERAL_RE=/(?<![0-9])([0-9]{1,2})\s*[:：比]\s*([0-9]{1,2})(?![0-9])/g;
const FRAMINGS=[['全身',FULL_BODY_RE],['半身',/半身|腰部以上/],['近景',/近景|特写|大头照|肩颈以上/],['中景',/中景|膝盖以上/]];
const CAPTURES=[['对镜',/对镜|对着镜子拍|镜子前(?:拍|自拍)/],['定时',/定时自拍|定时拍|手机定时|倒计时拍/],['手持',/手持|拿着手机拍|手拿手机拍/],['第三人',/第三人|旁人帮拍|别人帮拍/],['第一视角',/第一[人称]*视角/]];
const {excludesPeople}=require('./photo-subject.cjs');
const photoDirections=text=>String(text||'').trim();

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
  const indices=[...new Set(Array.isArray(refIndices)?refIndices.filter(i=>Number.isInteger(i)&&i>0&&i<=MAX_REFERENCES):[])];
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

const GROUP_NOTE='【组照衔接】最后一张是本组首张成片，沿用其中的衣着、物件和环境，动作与神情依本张安排。';
function readPortrait(source){
  const unchanged={body:source,multiPerson:false};
  const opening=/^([^\r\n]+)\r?\n/u.exec(source);
  if(!opening)return unchanged;
  const frame=require('./photo-history.cjs').readHeader(opening[1]);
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
  const note=groupSuffix(body);
  const content=body.slice(0,body.length-note.length);
  const cut=content.lastIndexOf('\n');
  const fragment=content.slice(cut+1);
  if(cut>=0&&fragment&&frame.end.startsWith(fragment))return {...frame,body:content.slice(0,cut).replace(/\r$/u,'')+note};
  // Older saved shots can exhaust the limit inside the scene, before
  // the closing line. Require their generated preamble as a second marker.
  if(frame.long&&/^(?:参考图用途（严格按编号）：\r?\n参考图1：角色身份：|用户原话中明确指定的维度最高优先级，本张补写方案不覆盖用户要求。|本次画面要求具有最高优先级)/u.test(body))
    return {...frame,body};
  return unchanged;
}
function applyFaceLock(prompt,refIndices=[1],options={}){
  const source=String(prompt||'');
  const {body}=readPortrait(source);
  const [start,end]=faceLockLines(refIndices,options);
  if(!start)return source;
  const limit=options.limit??Infinity;
  return [start,body.slice(0,limit-start.length-end.length-2),end].join('\n');
}
function mediaSummary(text){
  text=String(text);
  const {body,end}=readPortrait(text);
  const rows=(end?body:text).split(/\r?\n/u);
  const labeled=rows.find(row=>/^(?:本次画面要求|具体画面（模型补充）|用户原话)：/u.test(row));
  if(labeled)return labeled.split('：').slice(1).join('：');
  return end?body:text;
}

function sanitizeFoodPrompt(raw){
  return String(raw??'');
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

// A clothing shot defaults to full length only when the requested shot allows it.
function fullBodyShot(kind,request,framing,description){
  for(const text of [request,framing,description]){
    if(!text)continue;
    const choice=requestedDimension(text,FRAMINGS);
    if(choice)return choice.type==='全身';
    if(FULL_BODY_RE.test(text))return false;
  }
  return kind==='outfit';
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
  face:'角色身份：主脸锚点，权重最高，只参考脸型和五官比例，不固定表情、衣服或背景',
  side:'角色身份：补充脸部角度，只参考脸型和五官比例，不固定表情、衣服或背景',
  body:'角色体态：仅参考身高、肩宽、腰身和腿部比例，不复制脸、衣服、姿势和背景',
  outfit:'当前穿搭：只参考衣服，用户指定其他衣服时按用户要求',
  continuation:'来源成片：延续实际可见的衣服、主体和环境',
  scene:'来源成片：保留未要求调整的主体与细节',
  upload:'用户改图来源：保留未要求修改的主体与细节',
  guest:'用户身份或互动参考：逐人绑定，不与角色身份混合',
  object:'用户画面参考：参考本次指定的物件、地点或构图'
};
const CONTINUED_IDENTITY='，人物身份仍按原始身份图';
const REFERENCE_HEADER='参考图用途（严格按编号）：';
function describeReferences(roles){
  return roles.length?REFERENCE_HEADER+'\n'+roles.map((r,i)=>'参考图'+(i+1)+'：'+r).join('\n'):'';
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
  const sourceRefIndex=add(sourceImage,roleInFrame?PURPOSE.continuation+(faceIndices.length?CONTINUED_IDENTITY:''):PURPOSE.scene);
  const userRefIndex=add(userImage,kind==='edit'?PURPOSE.upload:roleInFrame?PURPOSE.guest:PURPOSE.object);
  const requiredReferences=references.filter((ref,i)=>faceIndices.includes(i+1)||ref===sourceImage||ref===userImage);
  return {references,referenceRoles,faceIndices,sourceRefIndex,userRefIndex,requiredReferences};
}
function groupNote(hasFace){
  return '\n最后一张参考图为本组首张成片，只延续可见衣服、主体与环境；'+
    (hasFace?'原始身份图继续决定人物长相，':'')+'本张角度动作表情以本张方案为准。';
}
function groupSuffix(body){
  return body.endsWith('\n'+GROUP_NOTE)?'\n'+GROUP_NOTE:require('./photo-history.cjs').groupSuffix(body);
}
function withGroupReference(prompt){
  const {body,end,multiPerson}=readPortrait(prompt);
  const ids=end?prompt.split('\n',1)[0].match(/\d+/g).map(Number):[];
  const suffix=groupSuffix(body);
  return renderPrompt(suffix?body.slice(0,-suffix.length):body,ids,multiPerson,true);
}
function renderPrompt(body,ids,multiPerson,group=false){
  const suffix=group?groupNote(ids.length>0):'';
  const limit=8000-suffix.length;
  return (ids.length?applyFaceLock(body,ids,{multiPerson,limit}):body.slice(0,limit))+suffix;
}
// Only rebind labels emitted by the phone, never numbered prose in a user's description.
function reindexReferencePrompt(prompt,kept){
  const {body,multiPerson}=readPortrait(prompt);
  const suffix=groupSuffix(body),plain=suffix?body.slice(0,-suffix.length):body;
  let roles=[],lines;
  if(plain.startsWith(REFERENCE_HEADER+'\n')){
    lines=plain.split('\n');
    const labels=[...Object.values(PURPOSE),PURPOSE.continuation+CONTINUED_IDENTITY];
    for(let i=1;i<=MAX_REFERENCES;i++){
      const label=labels.find(role=>lines[i]==='参考图'+i+'：'+role);
      if(!label)break;
      roles.push(label);
    }
    if(!roles.length)return prompt;
    lines=lines.slice(roles.length+1);
  }else{
    const saved=require('./photo-history.cjs').previousReferences(plain);
    if(!saved)return prompt;
    roles=saved.keys.map(key=>PURPOSE[key]);
    lines=saved.content.split('\n');
  }
  const referenceRoles=[],faceIndices=[];
  let guest=0;
  for(const index of kept){
    let role=roles[index];
    if(!role)continue;
    if(role===PURPOSE.face||role===PURPOSE.side){
      if(!faceIndices.length)role=PURPOSE.face;
      faceIndices.push(referenceRoles.length+1);
    }
    if(role===PURPOSE.guest)guest=referenceRoles.length+1;
    if(!faceIndices.length)role=role.replace(CONTINUED_IDENTITY,'');
    referenceRoles.push(role);
  }
  // Source and user instructions live directly after the generated role rows.
  // Stop at the first prose line, even if a later user line resembles an instruction.
  let offset=0;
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
  if(referenceRoles.length)result.unshift(describeReferences(referenceRoles));
  const joint=Boolean(multiPerson&&faceIndices.length&&guest);
  return renderPrompt(result.join('\n'),joint?[...faceIndices,guest]:faceIndices,joint,Boolean(suffix&&kept.includes(roles.length)));
}
const PRIORITY_RULE='本次画面要求具有最高优先级（画风、光线、色调、构图、景别、角度、动作、神态、衣着和场景均以本次画面要求为准）；下方默认画风、人物设定与日常背景仅补充未说明的细节，不得覆盖或改写本次画面要求。';

function shotSizes(defaultSize,aspectRatio='',_raw='',_original='',count=1){
  const total=Math.max(1,Math.min(4,Math.trunc(Number(count))||1));
  const {ratio:preferred,tier,exact}=parseSizeSetting(defaultSize);
  const explicit=String(aspectRatio||'').trim();
  const hasExplicit=Boolean(explicit&&!/^(?:auto|自动|默认)$/iu.test(explicit));
  const ratio=hasExplicit?requestedRatio(explicit,preferred,preferred):preferred;
  const size=exact&&ratio===preferred?exact:TIERS[tier][ratio];
  return Array.from({length:total},()=>({userForShot:'',ratio,userRatio:'',size}));
}

function buildShotPrompts({role,rawPrompt,kind:baseKind='selfie',noPerson=false,othersOnly=false,scheduleState=null,outfitImage='',count=1,stitchSchedule=true,stylePrompt='',defaultSize='3:4 2K',aspectRatio='',mode='new',sourceImage='',userImage='',hasHumanOverride=null,shotPlan=[]}){
  const raw=String(rawPrompt||'').trim();
  const savedStyle=String(stylePrompt??'');
  const total=Math.max(1,Math.min(4,Math.trunc(Number(count))||1));
  const requests=shotSizes(defaultSize,aspectRatio,'','',total);
  const descriptions=numberedRequests(raw,total);
  const editing=baseKind==='edit'||mode==='edit';
  const kind=['selfie','outfit','food','scene','edit'].includes(baseKind)?baseKind:'selfie';
  const emptyFrame=Boolean(noPerson)&&!editing;
  const roleInFrame=!emptyFrame&&!othersOnly&&hasHumanOverride!==false&&['selfie','outfit'].includes(kind);

  return requests.map(({ratio,size,userRatio},index)=>{
    const proposed=shotPlan[index]||(total>1?fallbackShot(emptyFrame?'scene':kind,index):{});
    const spec={};
    for(const [key,text] of Object.entries(proposed)){
      if(emptyFrame&&key==='expression')continue;
      const value=String(text||'').trim();
      if(value)spec[key]=value;
    }

    const customStyle=!editing&&savedStyle.trim()&&!isDefaultStyle(savedStyle)?savedStyle:'';
    const useDefaultSelfieStyle=roleInFrame&&!editing&&!customStyle;
    const appearance=roleInFrame?role?.appearancePrompt?.trim()||'':'';
    const isFullBody=fullBodyShot(kind,'',spec.framing,descriptions[index]);

    const {references,referenceRoles,faceIndices,sourceRefIndex,userRefIndex,requiredReferences}=selectReferences(role,{
      roleInFrame,
      noPerson:emptyFrame,
      kind,
      sourceImage:mode==='edit'||kind==='edit'?sourceImage:'',
      outfitImage:roleInFrame&&stitchSchedule&&!editing?outfitImage:'',
      userImage:editing||roleInFrame?userImage:''
    });

    const lines=[];
    const hasPresets=Boolean(useDefaultSelfieStyle||customStyle||appearance||(roleInFrame&&stitchSchedule&&scheduleState)||referenceRoles.length||total>1||emptyFrame);
    if(hasPresets)lines.push(PRIORITY_RULE);
    if(emptyFrame)lines.push('人物不入镜。');
    if(raw)lines.push(hasPresets?'本次画面要求：'+raw:raw);
    if(Object.keys(spec).length)lines.push('本张具体拍摄方案：'+JSON.stringify(spec));

    if(useDefaultSelfieStyle)lines.push(SELFIE_STYLE);
    if(customStyle)lines.push('默认画风与拍照质感：'+customStyle);
    if(appearance)lines.push('人物固定外貌特征：'+appearance);
    if(roleInFrame&&stitchSchedule&&scheduleState&&!editing){
      const {sanitizeForbiddenText,promptWeather}=require('./schedule-core.cjs');
      const scene=sanitizeForbiddenText(scheduleState.scene,'',scheduleState.sleepProfile);
      const weather=scheduleState.weatherText||promptWeather(scheduleState.weather)||'';
      const lifeParts=[];
      if(scheduleState.outfit)lifeParts.push('今日穿搭服饰：'+scheduleState.outfit);
      if(scene)lifeParts.push('当前所处环境场景：'+scene);
      if(weather)lifeParts.push('当前天气：'+weather);
      if(lifeParts.length)lines.push(lifeParts.join('；'));
    }
    if(roleInFrame&&stitchSchedule&&scheduleState){
      const intensity=scheduleState.currentSlot?.moodIntensity||scheduleState.currentSlot?.mood_intensity;
      const mood=scheduleState.mood;
      if(intensity)lines.push('当前情绪强度：'+intensity+'，用自然眉眼和嘴角变化表达，不强行夸张。');
      if(mood)lines.push('当前心情底色：'+mood+'。表情优先遵从本次画面要求，心情只补未说明的部分。');
    }

    const referenceNotes=[];
    if(sourceRefIndex){
      if(kind==='edit')referenceNotes.push(`以参考图${sourceRefIndex}为改图来源，仅按本次要求调整，保留未要求改变的主体与细节。`);
      else if(roleInFrame)referenceNotes.push(`基于参考图${sourceRefIndex}做局部或延续修改，以原图实际可见的衣服、环境与光线为准，${faceIndices.length?'人物身份以原始身份参考图为准；':''}表情按本次画面要求与当前心情变化。只按本次要求调整画面。`);
      else referenceNotes.push('基于参考图'+sourceRefIndex+'继续拍摄同一主体，以原图实际可见的环境与光线为准。');
    }
    if(userRefIndex){
      const purpose=kind==='edit'?'以这张图片为改图来源，仅按本次要求调整，保留未要求改变的主体与细节。'
        :roleInFrame?'请自然呼应或互动其中元素，不改变角色主身份特征。':'只参考用户本次指定的元素。';
      referenceNotes.push('参考图'+userRefIndex+'是用户本次提供的图片。'+purpose);
    }
    if(total>1)lines.push('本组第'+(index+1)+'/'+total+'张，'+(roleInFrame
      ?'保持同一个人、同一套衣服和同一个场景；若本次画面要求对本张另有指定，以本次画面要求为准。'
      :'保持同一主体与环境，按本次画面要求自然变化角度与构图。'));
    if(roleInFrame)lines.push(useDefaultSelfieStyle?captureNote(spec,descriptions[index],isFullBody):CAPTURE_POLICY);
    if(referenceRoles.length)lines.unshift(describeReferences(referenceRoles),...referenceNotes);
    const joint=Boolean(faceIndices.length&&userRefIndex);
    const prompt=renderPrompt(lines.join('\n'),joint?[...faceIndices,userRefIndex]:faceIndices,joint);
    return {shotIndex:index,kind,roleInFrame,noPerson:emptyFrame,prompt,references,requiredReferences,referenceRoles,faceIndices,spec,size,ratio,userRatio};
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
  photoDirections,excludesPeople,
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

