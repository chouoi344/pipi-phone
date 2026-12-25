// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// The request is written by the user ("你"); the image description is
// written by the role ("我"). Export only the resulting flags and kind.
const noExtras=/(?:其他(?:的)?人(?:物)?|其余人|别的人|别人|旁人|路人|闲杂人(?:等)?|陌生人)/gu;
const noSubject=/(?:不要|别|不用|禁止|不许|不想|避免|不能|不准|不需要|没有|没|无)(?:再|让|看见|看到|出现|带上?|有|留下|包含|拍摄?|拍到|拍出|露出|展示|显示|加入|画出)*(?:任何|一个|半个|一位|什么)?(?:人物|人像|人影|人脸|角色|本人|人)(?!物品|生|工|造)/u;
// Only a portrait in the same text can qualify an empty *background*.
// Never use a model-written selfie to cancel a user's empty-scene request.
const emptyBackdrop=/(?:背景|身后|背后|后方|窗外|四周|周围|远处|旁边)(?:里|中|面|都|也|请|是)*(?:(?:没(?:有)?|无|(?:不要|别|避免|不能)(?:有|出现|拍到)?)(?:任何|一个|半个)?(?:人影|人物|人)(?!脸|像)|一个人(?:也|都)没有)/gu;
const emptyLocation=/荒无人烟|无人(?:区|驾驶|值守)|(?:无人|没人|没有人)的(?!画面|场景|照片|图|相片|那张)(?=\p{Script=Han})/gu;
const portraitCue=/自拍|全身照|半身照|合影|合照|[我你](?:一个人|独自|自己)?(?:站|坐|靠|倚|走|躺)在/u;
const sceneOnly=/(?:只|仅)(?:拍|画|留|要)(?:一张)?(?:荒无人烟|无人|没人|没有人)|(?:不要|不用|别|不想|取消|不拍|不需要)(?:再|拍|发|你的|我的)*(?:自拍|全身照|半身照|合影|合照)/u;
function excludesPeople(text,role,request=false){
  // Protect "其他人不要入镜" as well as "不要让其他人入镜" from
  // being read as a blanket instruction about everyone in the frame.
  let words=String(text||'').replace(/\s+/gu,'')
    .replace(/(?:不要|别|不想|不用|拒绝|避免)(?:拍|用|来)?(?:空镜|空景|纯风景|无人照|无人场景)|无人机/gu,'')
    .replace(noExtras,'旁观者');
  if(/人/u.test(words)&&!sceneOnly.test(words)&&(portraitCue.test(words)||showsRole(role,words,request)))
    words=words.replace(emptyBackdrop,' ').replace(emptyLocation,' ');
  return /空镜|空景|静物照|纯静物|(?:纯|仅|只)(?:拍|要|看|留|有)?(?:风景|景物|景色|景观|街景|自然景观)|只拍(?:衣服|衣物|桌面|食物|物品|窗外|天空|街道)|(?:人物|人)(?:都)?(?:不要|别|不用|不)(?:入镜|出镜|出现)|(?:一个人|人影|人物)(?:也|都)?没有/u.test(words)||
    noSubject.test(words)||/\b(?:no people|no humans|without (?:any )?people|empty (?:scene|landscape))\b/iu.test(String(text||''));
}
const outfit=/(?:全身(?:照|像|穿搭|入镜|出镜|自拍)|从头到脚|穿搭(?!杂志|书|海报|图鉴)|ootd|整套衣服)/iu;
const other=/(?:陌生(?:的)?(?:人|男|女|少年|青年|小孩)|路人|行人|旁人|别人|另一(?:位|个|名)|一(?:位|个|名)(?:男|女|少年|青年|小孩)|\b(?:strangers?|passerby|passersby)\b)/iu;
const otherSubject=/(?:拍摄?|拍下|拍到|画|记录)(?:一[张个幅位名]|了|那|这|个|位|名|的|远处|公园里){0,5}(?:陌生|路人|行人|同事|朋友(?!圈)|室友|闺蜜|孩子|家人|别人)|(?:同事|朋友|他|她|室友|闺蜜)的(?:独照|自拍|单人照|肖像)/u;
const photographer=/(?:拍下|拍到|拍摄|记录|抓拍)[^，。；\n]{0,30}(?:陌生|路人|行人|别人)/u;
const onlyOther=/(?:只|仅|单独)(?:想|要)?(?:拍摄?|画|有|看|给)?(?:一[个名位])?(?:他|她|同事|朋友|好友|室友|家人|闺蜜|小孩|孩子|陌生|别人|旁人|其他人|路人|行人)|(?:只拍|只画)(?:一只)?(?:猫|狗|宠物)|(?:他|她|同事|朋友|路人|陌生人)(?:自己|单独|一人)的?(?:自拍|照片|肖像)|(?:不要|别|不用)拍(?:到)?(?:本人|角色)/u;
const excludedExtras=new RegExp(
  '(?:不要|别|没有|避免|禁止|不让|不拍)(?:有|让|出现|拍到|拍)?'+noExtras.source+
  '|'+noExtras.source+'(?:都)?(?:不要|别|不)(?:入镜|出镜|出现)','gu');
const absent=who=>new RegExp('(?:'+who+'|角色|本人)(?:本人)?(?:不要|别|不用|不)(?:入镜|出镜|出现)|(?:别|不要|不用)让(?:'+who+'|角色|本人)(?:入镜|出镜|出现)','u');
const excludedByUser=absent('你'),excludedByRole=absent('我');
function excludesRole(text,request=false){
  const words=text.replace(excludedExtras,'');
  if((request?excludedByUser:excludedByRole).test(words)||onlyOther.test(words))return true;
  if(/(?:与|和|跟|同)(?:我|你|本人)(?:一起)?(?:同框|合影|合照|自拍)/u.test(words))return false;
  return otherSubject.test(words)||photographer.test(words);
}
function showsRole(role,text,request=false){
  if(!text)return false;
  const named=[role?.name,role?.remark].some(name=>name?.length>=2&&
    text.split(name).slice(1).some(after=>/^(?:在|正|坐|站|靠|躺|穿|身穿|拿|捧|端|走|对镜|出镜|入镜|和|与|跟|的(?:照片|自拍|人像|肖像|穿搭|全身照))/u.test(after.trim())));
  if(named)return true;
  if(request)return /(?:只拍你|只有你|你(?:本人|入镜|出镜|自己(?:入镜|出镜))|(?:画|拍|发|看看)你(?:的)?(?:照片|人像|肖像|穿搭|全身照)|画你(?=$|[，。；、\s])|(?:我和你|你和我|我们)(?:一起)?(?:合影|合照|同框))/u.test(text);
  return /(?:本人|角色(?:本人|穿|坐|站|靠|在|入镜|出镜)|只有我|(?:镜头|画面|照片|镜子)(?:里|中|前|内)(?:的|是)?我|的我(?:[，。；、\s]|$)|我(?:穿|身着|端|拿(?!的)|捧|抱|坐|站|靠|躺|走|望|看向|手持|手拿|入镜|出镜|对镜|与|和|跟|的(?:照片|人像|肖像|全身照)|在[^，。；拍\n]{0,20}(?:坐|站|靠|躺|喝|吃|看书|微笑|端|捧|拿|穿|看向镜头))|\b(?:photo of me|portrait of me|I am (?:standing|sitting|holding|wearing))\b)/iu.test(text);
}

// A portrait, a photo of someone else, and an empty frame have different
// privacy requirements. Only the last one should remove all human details.
function resolve(role,{kind='scene',description='',request='',othersOnly=false,infer=true}={}){
  const fallback=kind==='food'?'food':'scene';
  const scene={kind:fallback,roleInFrame:false,noPerson:false};
  if(excludesPeople(request,role,true)||excludesPeople(description,role))return {...scene,noPerson:true};
  if(othersOnly||excludesRole(request,true)||excludesRole(description))return scene;
  const subjects=description.replace(excludedExtras,'');
  const visible=showsRole(role,subjects)||showsRole(role,request,true);
  if(!visible&&other.test(subjects)&&!/(?:背景(?:中|里)?有|帮我拍)/u.test(subjects))return scene;
  if(kind==='selfie'||kind==='outfit')return {kind,roleInFrame:true,noPerson:false};
  if(!infer)return scene;
  const portrait=visible||/(?:自拍|对镜|人物(?:站|坐|靠|穿|正脸)|\bselfie\b)/iu.test(subjects)||
    /(?:自拍|拍你自己)/u.test(request);
  const fullBody=outfit.test(subjects)||portrait&&/全身|落地镜/u.test(subjects);
  if(!portrait&&!fullBody)return scene;
  return {kind:fullBody?'outfit':'selfie',roleInFrame:true,noPerson:false};
}

module.exports={resolve,excludesPeople,excludesRole};
