// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Verify both ends of saved portrait instructions before extracting user text.
// Keep support for 0.16.4 and the two intermediate full-body formats.
const FACE_ANCHOR='以主脸图为准，准确还原脸部轮廓、下巴形状、双眼间距和口鼻位置。主脸只用于本人，合照中其他人的长相各自独立。';
const PREVIOUS_BODY_ANCHOR='全身取景时，主脸图是角色本人唯一的长相依据。保持原有眉眼形状、鼻唇轮廓、下颌线和面部质感，按本张角度和遮挡还原可见细节。';
const FULL_BODY_ANCHOR='是角色本人唯一的长相依据。严格还原脸型、五官比例和年龄感，保留脸部轮廓、下巴形状、双眼间距和口鼻位置。未指定新造型时沿用本人的发型。';
// The two lines delimit only the generated portrait instructions. The
// reference numbers refer to the submitted images after deduplication.
function storedFrameLines(refIndices=[1],{multiPerson=false,fullBody=false}={},previous=false){
  if(!Array.isArray(refIndices))return [];
  const ids=[...new Set(refIndices.filter(i=>Number.isInteger(i)&&i>0&&i<=8))];
  if(!ids.length)return [];
  const partner=multiPerson&&ids.length>1?ids.pop():0;
  const [main,...views]=ids;
  const start='【出镜人物】参考图'+main;
  const side=views.length?'参考图'+views.join('、')+'补足侧面或遮挡区域':'';
  const companion=partner?'同伴取自参考图'+partner+'，分别绘制两人的面部特征与服装。':'';
  const check='【人物核对】角色对应参考图'+main+(partner?'，同伴对应参考图'+partner:'')+'。';
  if(fullBody&&!previous){
    const heading=start+FULL_BODY_ANCHOR+(side?side+'，不混合五官。':'')+companion+'服装、场景、表情和画风按本张要求。';
    return [heading,check+'全身照中可见的眉眼、鼻唇和下颌与主脸图一致，保留本人的面部质感。'];
  }
  // The longer full-body variant is only reconstructed to recognize saved plans.
  const heading=[
    start+'提供角色的脸型、五官比例和相对位置。',
    FACE_ANCHOR,
    fullBody&&PREVIOUS_BODY_ANCHOR,
    side&&side+'。',
    fullBody&&views.length&&'仅补主脸图看不到的部分，不混合多张脸的五官。',
    companion,
    '表情与视线响应本次动作，光线和风格由拍摄要求决定。'
  ].filter(Boolean).join('');
  const end=check+(fullBody?'即使人物在画面中较小，仍应能从可见的眉眼、五官比例和下颌认出主脸图里的本人。':'');
  return [heading,end];
}
function readHeader(header){
  if(header.startsWith('【出镜人物】')){
    const previous=header.includes(PREVIOUS_BODY_ANCHOR);
    const multiPerson=header.includes('同伴取自'),fullBody=previous||header.includes(FULL_BODY_ANCHOR);
    const [start,end]=storedFrameLines(header.match(/\d+/g)?.map(Number)||[],{multiPerson,fullBody},previous);
    // Saved group plans may carry the shorter previous header.
    if(start&&(header===start||!fullBody&&header===start.replace(FACE_ANCHOR,'')))return {end,multiPerson,fullBody};
  }
  return readClassicHeader(header);
}

function readClassicHeader(header){
  if(/^严格保持参考图[1-8](?:、[1-8])*中(?:同一)?人物特征$/u.test(header))
    return {multiPerson:false,end:'再次强调：人物的脸必须与旧样图一致'};
  if(/^严格保持每位人物的身份识别特征（参考图[1-8](?:、[1-8])+）$/u.test(header))
    return {multiPerson:true,end:'再次强调：每位人物的脸必须与旧样图一致'};
  const match=/^严格保持参考图([1-8])对应人物的长相。以脸部轮廓、下巴形状、双眼间距和口鼻位置识别角色。脸部参考图只用来认长相。身份参考图不决定打光、构图、画风和修饰效果。(?:参考图[1-8](?:、[1-8])?只补主参考图看不到的脸部角度和遮挡细节，不能把几张脸合成一个新长相。)?(?:同框的另一人按参考图([1-8])识别。两个人的脸和衣服分别对应，不能互换。)?让眉眼、视线和嘴角跟随这次的动作和心情，无需模仿样片里的神情。$/u.exec(header);
  if(!match)return null;
  const [,main,guest]=match;
  const end=guest?'身份复核：角色对照参考图'+main+'，另一人对照参考图'+guest+'，各自应能单独认出。'
    :'身份复核：即使换了角度和表情，仍能从五官和下颌认出参考图'+main+'里的本人。';
  return {end,long:true,multiPerson:Boolean(guest)};
}
function groupSuffix(body){
  return body.match(/\n最后一张参考图为本组首张成片，只延续可见衣服、主体与环境；(?:原始身份图继续决定人物长相，)?本张角度动作表情以本张方案为准。$/u)?.[0]||'';
}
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
// Translate the bounded list on in-progress 0.16.4 shots only.
function previousReferences(body){
  const prefix='【随附图片】\n',suffix='\n【图片说明结束】\n';
  if(!body.startsWith(prefix))return null;
  const end=body.indexOf(suffix,prefix.length);
  if(end<0)return null;
  const keys=body.slice(prefix.length,end).split('\n').map((row,i)=>
    Object.keys(PURPOSE).find(k=>row==='参考图'+(i+1)+'：'+PURPOSE[k]));
  if(keys.length>8||keys.includes(undefined))return null;
  return {keys:keys.map(k=>k==='edit'?'scene':k),content:body.slice(end+suffix.length)};
}
module.exports={readHeader,groupSuffix,previousReferences};
